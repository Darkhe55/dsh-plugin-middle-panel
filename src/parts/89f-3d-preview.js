
    // Vertex clustering: cheap decimation that keeps the silhouette when a mesh
    // is far too heavy for an interactive preview.
    const MAX_PREVIEW_TRIANGLES = 800000;
    // A single preview must not allocate more than this; larger files are refused with an
    // explanation instead of being parsed and then dying somewhere inside WebGL.
    const MAX_PREVIEW_BYTES = 192 * 1024 * 1024;
    // The edge census is the one pass whose memory grows with the mesh, so it gets its own
    // budget: past it the answer is "not analysed" rather than a multi-hundred-MB Map.
    const WATERTIGHT_BUDGET = { maxTriangles: 120000, maxVertices: 200000, maxEdges: 400000 };

    // All model limits live in one place so the refusal message, the toolbar hint and
    // resourceReport() cannot disagree about which budget stopped a file.
    const MESH_LIMITS = {
      bytes: MAX_PREVIEW_BYTES,
      triangles: MAX_PREVIEW_TRIANGLES,
      watertightForegroundTriangles: WATERTIGHT_BUDGET.maxTriangles,
      watertightVertices: WATERTIGHT_BUDGET.maxVertices,
      watertightEdges: WATERTIGHT_BUDGET.maxEdges,
      sliceBudgetMs: 8,
      sliceHardCapMs: 16,
    };

    // Triangle count a container of this size can plausibly hold. Binary meshes store 9
    // floats per triangle (36 bytes); text formats spend far more per triangle, so this is
    // a hint for the user, never a reason to reject a file.
    const estimateTriangles = (bytes) => {
      const size = Number(bytes) || 0;
      if (!size) return 0;
      return Math.max(0, Math.floor(size / 36));
    };

    const formatBytes = (value) => {
      const size = Number(value) || 0;
      if (size >= 1024 * 1024 * 1024) return (size / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (size >= 1024 * 1024) return Math.round(size / (1024 * 1024)) + ' MB';
      if (size >= 1024) return Math.round(size / 1024) + ' KB';
      return size + ' B';
    };

    /** Decide, before reading bytes, whether a model may be previewed at all. */
    const modelBudgetCheck = (info, path) => {
      const size = Number(info && info.size) || 0;
      const limit = MESH_LIMITS.bytes;
      if (size > limit) {
        return {
          ok: false,
          reason: 'bytes',
          size,
          limit,
          estimatedTriangles: estimateTriangles(size),
          message: t('模型 {size}，超过预览上限 {limit}（约 {triangles} 个三角形）。请先简化或分块导出后再打开。', {
            size: formatBytes(size),
            limit: formatBytes(limit),
            triangles: estimateTriangles(size).toLocaleString(),
          }),
        };
      }
      return {
        ok: true,
        reason: '',
        size,
        limit,
        estimatedTriangles: estimateTriangles(size),
        message: '',
      };
    };

    // Last outcome, shown in the toolbar hint and in resourceReport() so a real-file test
    // says exactly which budget was hit instead of guessing.
    let lastModelBudget = null;
    const recordModelBudget = (entry) => {
      lastModelBudget = Object.assign({ at: Date.now() }, entry);
      return lastModelBudget;
    };
    const modelBudgetReport = () => ({
      limits: MESH_LIMITS,
      last: lastModelBudget,
    });


    /** Chunked float storage: avoids a plain array of millions of Numbers. */
    const makeFloatChunks = (chunkFloats) => {
      const size = Math.max(3, chunkFloats || 12288);
      const chunks = [];
      let length = 0;
      return {
        push3(x, y, z) {
          const tail = chunks[chunks.length - 1];
          if (!tail || tail.used + 3 > tail.data.length) {
            chunks.push({ data: new Float32Array(size), used: 0 });
          }
          const current = chunks[chunks.length - 1];
          current.data[current.used] = x;
          current.data[current.used + 1] = y;
          current.data[current.used + 2] = z;
          current.used += 3;
          length += 3;
        },
        get length() {
          return length;
        },
        bytes() {
          return chunks.length * size * 4;
        },
        copyInto(target) {
          let offset = 0;
          for (const chunk of chunks) {
            target.set(chunk.data.subarray(0, chunk.used), offset);
            offset += chunk.used;
          }
          return offset;
        },
        release() {
          chunks.length = 0;
          length = 0;
        },
      };
    };

    const meshBoundsSliced = (positions, options) => {
      const vertexCount = Math.floor(positions.length / 3);
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      return runSliced(
        vertexCount,
        (from, to) => {
          for (let index = from; index < to; index += 1) {
            const base = index * 3;
            const x = positions[base];
            const y = positions[base + 1];
            const z = positions[base + 2];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
          }
        },
        Object.assign({ chunk: 24000 }, options),
      ).then((run) => {
        if (run.cancelled) return null;
        return {
          minX,
          minY,
          minZ,
          maxX,
          maxY,
          maxZ,
          size: [maxX - minX, maxY - minY, maxZ - minZ],
          radius: Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6) / 2,
          run,
        };
      });
    };

    // Two passes so the result is a single correctly sized Float32Array: the first counts
    // surviving triangles, the second fills them. Both passes yield and honour the signal.
    const decimateMeshSliced = (positions, target, bounds, options) => {
      const triangles = Math.floor(positions.length / 9);
      if (triangles <= target) return Promise.resolve({ positions, reduced: false, triangles, truncated: false });
      const span = Math.max(bounds.size[0], bounds.size[1], bounds.size[2], 1e-6);
      const resolution = Math.max(8, Math.min(512, Math.round(Math.sqrt(target / 2))));
      const cell = span / resolution;
      const cellOf = (x, y, z) =>
        Math.floor((x - bounds.minX) / cell) +
        ',' +
        Math.floor((y - bounds.minY) / cell) +
        ',' +
        Math.floor((z - bounds.minZ) / cell);
      // Representative vertex per cell: first one seen, exactly like the old synchronous
      // version, so previews look the same.
      const reps = new Map();
      const repCoords = makeFloatChunks();
      const repIndex = (x, y, z) => {
        const key = cellOf(x, y, z);
        const seen = reps.get(key);
        if (seen !== undefined) return seen;
        const index = repCoords.length / 3;
        reps.set(key, index);
        repCoords.push3(x, y, z);
        return index;
      };
      let survivors = 0;
      return runSliced(
        triangles,
        (from, to) => {
          for (let triangle = from; triangle < to; triangle += 1) {
            const base = triangle * 9;
            const a = repIndex(positions[base], positions[base + 1], positions[base + 2]);
            const b = repIndex(positions[base + 3], positions[base + 4], positions[base + 5]);
            const c = repIndex(positions[base + 6], positions[base + 7], positions[base + 8]);
            if (a === b || b === c || a === c) continue;
            if (survivors < target) survivors += 1;
          }
        },
        Object.assign({ chunk: 2048 }, options),
      ).then((first) => {
        if (first.cancelled) {
          reps.clear();
          repCoords.release();
          return { cancelled: true };
        }
        if (!survivors) {
          reps.clear();
          repCoords.release();
          return { positions, reduced: false, triangles, truncated: false };
        }
        const out = new Float32Array(survivors * 9);
        let written = 0;
        // Rep coordinates are read back through a flat copy: the chunk list is released
        // as soon as the copy exists, so only one representation is alive at a time.
        const flat = new Float32Array(repCoords.length);
        repCoords.copyInto(flat);
        repCoords.release();
        return runSliced(
          triangles,
          (from, to) => {
            for (let triangle = from; triangle < to && written < survivors; triangle += 1) {
              const base = triangle * 9;
              const a = reps.get(cellOf(positions[base], positions[base + 1], positions[base + 2]));
              const b = reps.get(cellOf(positions[base + 3], positions[base + 4], positions[base + 5]));
              const c = reps.get(cellOf(positions[base + 6], positions[base + 7], positions[base + 8]));
              if (a === b || b === c || a === c) continue;
              const offset = written * 9;
              out[offset] = flat[a * 3];
              out[offset + 1] = flat[a * 3 + 1];
              out[offset + 2] = flat[a * 3 + 2];
              out[offset + 3] = flat[b * 3];
              out[offset + 4] = flat[b * 3 + 1];
              out[offset + 5] = flat[b * 3 + 2];
              out[offset + 6] = flat[c * 3];
              out[offset + 7] = flat[c * 3 + 1];
              out[offset + 8] = flat[c * 3 + 2];
              written += 1;
            }
          },
          Object.assign({ chunk: 2048 }, options),
        ).then((second) => {
          reps.clear();
          if (second.cancelled) return { cancelled: true };
          // Deterministic ceiling: never hand more than `target` triangles to WebGL.
          const kept = Math.min(written, target);
          const result = kept === out.length / 9 ? out : out.subarray(0, kept * 9);
          return { positions: result, reduced: true, triangles: kept, truncated: triangles > kept };
        });
      });
    };

    const meshStatsSliced = (positions, options) => {
      const triangles = Math.floor(positions.length / 9);
      let area = 0;
      let volume = 0;
      return runSliced(
        triangles,
        (from, to) => {
          for (let triangle = from; triangle < to; triangle += 1) {
            const index = triangle * 9;
            const ax = positions[index];
            const ay = positions[index + 1];
            const az = positions[index + 2];
            const bx = positions[index + 3];
            const by = positions[index + 4];
            const bz = positions[index + 5];
            const cx = positions[index + 6];
            const cy = positions[index + 7];
            const cz = positions[index + 8];
            const ux = bx - ax;
            const uy = by - ay;
            const uz = bz - az;
            const vx = cx - ax;
            const vy = cy - ay;
            const vz = cz - az;
            area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
            volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
          }
        },
        Object.assign({ chunk: 4096 }, options),
      ).then((run) => (run.cancelled ? null : { area, volume: Math.abs(volume), run }));
    };

    // Edge census with an explicit budget. Over budget the answer is "unknown" (null), not
    // a slow crawl that builds a huge Map and freezes the panel.
    const watertightSliced = (positions, options) => {
      const opts = options || {};
      const budgets = opts.budgets || WATERTIGHT_BUDGET;
      const deadline = Number(opts.deadline) || 0;
      const triangles = Math.floor(positions.length / 9);
      if (triangles > budgets.maxTriangles) {
        return Promise.resolve({ watertight: null, skipped: true, reason: 'triangles' });
      }
      const edges = new Map();
      const vertexIds = new Map();
      const keyOf = (x, y, z) => x.toFixed(4) + ',' + y.toFixed(4) + ',' + z.toFixed(4);
      const vertexId = (x, y, z) => {
        const key = keyOf(x, y, z);
        const seen = vertexIds.get(key);
        if (seen !== undefined) return seen;
        if (vertexIds.size >= budgets.maxVertices) return -1;
        const id = vertexIds.size;
        vertexIds.set(key, id);
        return id;
      };
      let overflow = false;
      let timedOut = false;
      return runSliced(
        triangles,
        (from, to) => {
          for (let triangle = from; triangle < to && !overflow; triangle += 1) {
            if (deadline && Date.now() > deadline) {
              timedOut = true;
              break;
            }
            const base = triangle * 9;
            const ids = [
              vertexId(positions[base], positions[base + 1], positions[base + 2]),
              vertexId(positions[base + 3], positions[base + 4], positions[base + 5]),
              vertexId(positions[base + 6], positions[base + 7], positions[base + 8]),
            ];
            if (ids.some((id) => id < 0)) {
              overflow = true;
              break;
            }
            for (const [left, right] of [[0, 1], [1, 2], [2, 0]]) {
              let a = ids[left];
              let b = ids[right];
              if (a > b) {
                const swap = a;
                a = b;
                b = swap;
              }
              const key = a * 2097152 + b;
              edges.set(key, (edges.get(key) || 0) + 1);
              if (edges.size > budgets.maxEdges) {
                overflow = true;
                break;
              }
            }
          }
        },
        Object.assign({ chunk: 2048, shouldStop: () => timedOut }, options),
      ).then((run) => {
        if (run.cancelled) return { watertight: null, skipped: true, reason: 'cancelled' };
        if (timedOut) return { watertight: null, skipped: true, reason: 'time' };
        if (overflow) return { watertight: null, skipped: true, reason: 'edges' };
        for (const total of edges.values()) {
          if (total !== 2) return { watertight: false, skipped: false };
        }
        return { watertight: true, skipped: false };
      });
    };

    // The foreground census is deliberately small so it never delays the first frame. If
    // it gives up on size, the same analysis may continue in the background with a larger
    // budget and a wall-clock ceiling: the preview stays interactive and the label simply
    // fills in if the answer arrives in time.
    const WATER_TIGHT_BACKGROUND = {
      maxTriangles: 900000,
      maxVertices: 1200000,
      maxEdges: 3000000,
      timeBudgetMs: 4000,
      sliceBudgetMs: 12,
    };
    const analyzeWatertightInBackground = (positions, options) => {
      const opts = options || {};
      return watertightSliced(positions, {
        signal: opts.signal,
        budgets: WATER_TIGHT_BACKGROUND,
        budgetMs: WATER_TIGHT_BACKGROUND.sliceBudgetMs,
        deadline: Date.now() + WATER_TIGHT_BACKGROUND.timeBudgetMs,
        yieldTo: opts.yieldTo,
      });
    };

    /** Full pipeline: bounds → decimation → statistics, all sliced and cancellable. */
    const buildModelPreview = async (positions, options) => {
      const opts = options || {};
      const bounds = await meshBoundsSliced(positions, opts);
      if (!bounds) return { cancelled: true };
      if (opts.onStage) opts.onStage('decimate');
      const reduced = await decimateMeshSliced(positions, MAX_PREVIEW_TRIANGLES, bounds, opts);
      if (!reduced || reduced.cancelled) return { cancelled: true };
      const finalPositions = reduced.positions;
      const finalBounds = reduced.reduced ? await meshBoundsSliced(finalPositions, opts) : bounds;
      if (!finalBounds) return { cancelled: true };
      if (opts.onStage) opts.onStage('stats');
      const stats = await meshStatsSliced(finalPositions, opts);
      if (!stats) return { cancelled: true };
      if (opts.onStage) opts.onStage('watertight');
      const closed = await watertightSliced(finalPositions, opts);
      if (opts.signal && opts.signal.aborted) return { cancelled: true };
      return {
        cancelled: false,
        positions: finalPositions,
        reduced: reduced.reduced,
        truncated: reduced.truncated,
        triangles: finalPositions.length / 9,
        bounds: finalBounds,
        stats: {
          area: stats.area,
          volume: stats.volume,
          watertight: closed.watertight,
          watertightSkipped: closed.skipped,
          watertightReason: closed.reason || '',
        },
      };
    };
