
    // ---- PLY (ascii + binary little endian), OFF family, 3MF and Collada ----
    const PLY_SCALAR = {
      char: (view, at) => view.getInt8(at), int8: (view, at) => view.getInt8(at),
      uchar: (view, at) => view.getUint8(at), uint8: (view, at) => view.getUint8(at),
      short: (view, at) => view.getInt16(at, true), int16: (view, at) => view.getInt16(at, true),
      ushort: (view, at) => view.getUint16(at, true), uint16: (view, at) => view.getUint16(at, true),
      int: (view, at) => view.getInt32(at, true), int32: (view, at) => view.getInt32(at, true),
      uint: (view, at) => view.getUint32(at, true), uint32: (view, at) => view.getUint32(at, true),
      float: (view, at) => view.getFloat32(at, true), float32: (view, at) => view.getFloat32(at, true),
      double: (view, at) => view.getFloat64(at, true), float64: (view, at) => view.getFloat64(at, true),
    };
    const PLY_BYTES = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };

    const parsePly = async (bytes, options) => {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const stamp = new TextEncoder().encode('end_header');
      let headerStop = -1;
      for (let index = 0; index + stamp.length <= bytes.length; index += 1) {
        let match = true;
        for (let offset = 0; offset < stamp.length; offset += 1) {
          if (bytes[index + offset] !== stamp[offset]) {
            match = false;
            break;
          }
        }
        if (match) {
          headerStop = index;
          break;
        }
      }
      if (headerStop < 0) throw new Error(t('PLY 头部缺失（找不到 end_header）'));
      const head = decoder.decode(bytes.subarray(0, headerStop));
      const headerLines = head.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const formatLine = headerLines.find((line) => /^format\b/i.test(line)) || '';
      if (!formatLine) throw new Error(t('PLY 缺少 format 行'));
      const format = formatLine;
      const binary = /binary_little_endian/i.test(format);
      if (/binary_big_endian/i.test(format)) throw new Error(t('暂不支持大端 PLY'));
      if (!binary && !/ascii/i.test(format)) throw new Error(t('未知的 PLY 编码：{format}', { format }));

      const elements = [];
      let current = null;
      for (const line of headerLines.slice(1)) {
        const parts = line.split(/\s+/);
        if (parts[0] === 'element') {
          current = { name: parts[1], count: Number(parts[2]) || 0, properties: [] };
          elements.push(current);
        } else if (parts[0] === 'property' && current) {
          if (parts[1] === 'list') current.properties.push({ list: true, countType: parts[2], itemType: parts[3], name: parts[4] });
          else current.properties.push({ list: false, type: parts[1], name: parts[2] });
        }
      }

      let dataStart = headerStop;
      while (dataStart < bytes.length && bytes[dataStart] !== 0x0a) dataStart += 1;
      dataStart += 1;

      const positions = [];
      const colors = [];
      const indices = [];

      if (binary) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let cursor = dataStart;
        const total = elements.reduce((sum, element) => sum + element.count, 0) || 1;
        let processed = 0;
        const readScalar = (type) => {
          const key = String(type || '').toLowerCase();
          const reader = PLY_SCALAR[key];
          if (!reader) throw new Error(t('未知的 PLY 属性类型：{type}', { type }));
          const value = reader(view, cursor);
          cursor += PLY_BYTES[key];
          return value;
        };
        for (const element of elements) {
          for (let index = 0; index < element.count; index += 1) {
            const record = {};
            for (const property of element.properties) {
              if (property.list) {
                const count = readScalar(property.countType);
                const items = [];
                for (let item = 0; item < count; item += 1) items.push(readScalar(property.itemType));
                record[property.name] = items;
              } else {
                record[property.name] = readScalar(property.type);
              }
            }
            if (element.name === 'vertex') {
              positions.push(record.x || 0, record.y || 0, record.z || 0);
              if (record.red !== undefined) colors.push((record.red || 0) / 255, (record.green || 0) / 255, (record.blue || 0) / 255);
            } else if (element.name === 'face') {
              const face = record.vertex_indices || record.vertex_index || [];
              for (let item = 1; item + 1 < face.length; item += 1) indices.push(face[0], face[item], face[item + 1]);
            }
            processed += 1;
            if (processed % 20000 === 0) {
              checkAbort(options);
              reportProgress(options, processed / total);
              await yieldFrame();
            }
          }
        }
      } else {
        const rows = decoder.decode(bytes.subarray(dataStart)).split(/\r?\n/);
        let cursor = 0;
        const total = elements.reduce((sum, element) => sum + element.count, 0) || 1;
        let processed = 0;
        for (const element of elements) {
          for (let index = 0; index < element.count; index += 1) {
            const tokens = (rows[cursor] || '').trim().split(/\s+/).map(Number);
            cursor += 1;
            if (element.name === 'vertex') {
              positions.push(tokens[0] || 0, tokens[1] || 0, tokens[2] || 0);
              let offset = 3;
              for (const property of element.properties) {
                if (property.list) continue;
                if (property.name === 'red') colors.push(((tokens[offset] || 0) / 255), ((tokens[offset + 1] || 0) / 255), ((tokens[offset + 2] || 0) / 255));
                offset += 1;
              }
            } else if (element.name === 'face') {
              const count = tokens[0] || 0;
              for (let item = 1; item + 2 <= count; item += 1) indices.push(tokens[item] || 0, tokens[item + 1] || 0, tokens[item + 2] || 0);
            }
            processed += 1;
            if (processed % 20000 === 0) {
              checkAbort(options);
              reportProgress(options, processed / total);
              await yieldFrame();
            }
          }
        }
      }

      if (indices.length) {
        const soup = new Float32Array((indices.length / 3) * 9);
        for (let index = 0; index < indices.length; index += 1) {
          const base = indices[index] * 3;
          soup[index * 3] = positions[base] || 0;
          soup[index * 3 + 1] = positions[base + 1] || 0;
          soup[index * 3 + 2] = positions[base + 2] || 0;
        }
        return { positions: soup, colors: colors.length ? new Float32Array(colors) : null, points: false };
      }
      return { positions: new Float32Array(positions), colors: colors.length ? new Float32Array(colors) : null, points: true };
    };

    const parseOff = (bytes) => {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const lines = text.split(/\r?\n/);
      let cursor = 0;
      while (cursor < lines.length && !/^\s*(?:[NC]*OFF)\b/i.test(lines[cursor])) cursor += 1;
      if (cursor >= lines.length) throw new Error(t('OFF 头部缺失'));
      const flavour = ((lines[cursor].match(/([NC]*)OFF/i) || ['', ''])[1] || '').toUpperCase();
      cursor += 1;
      const nextNumbers = () => {
        while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
        const values = (lines[cursor] || '').trim().split(/\s+/).map(Number);
        cursor += 1;
        return values;
      };
      const counts = nextNumbers();
      const vertexCount = counts[0] || 0;
      const faceCount = counts[1] || 0;
      const positions = [];
      const colors = [];
      for (let index = 0; index < vertexCount; index += 1) {
        const values = nextNumbers();
        positions.push(values[0] || 0, values[1] || 0, values[2] || 0);
        if (flavour.includes('C')) {
          let offset = 3;
          if (flavour.includes('N')) offset += 3;
          const red = values[offset] || 0;
          const green = values[offset + 1] || 0;
          const blue = values[offset + 2] || 0;
          const alpha = values[offset + 3] === undefined ? 1 : values[offset + 3] / 255 || 1;
          colors.push(Math.min(1, red / 255 / alpha), Math.min(1, green / 255 / alpha), Math.min(1, blue / 255 / alpha));
        }
      }
      const soup = [];
      for (let face = 0; face < faceCount; face += 1) {
        const values = nextNumbers();
        const count = values[0] || 0;
        for (let item = 1; item + 2 <= count; item += 1) {
          for (const corner of [values[1], values[item + 1], values[item + 2]]) {
            soup.push(positions[corner * 3] || 0, positions[corner * 3 + 1] || 0, positions[corner * 3 + 2] || 0);
          }
        }
      }
      return { positions: new Float32Array(soup), colors: colors.length ? new Float32Array(colors) : null, points: false };
    };
    const parse3mf = async (bytes) => {
      const zip = await openZip(bytes);
      const modelEntry = zip.entries.find((entry) => /3D\/.*\.model$/i.test(entry.name)) || zip.entries.find((entry) => /\.model$/i.test(entry.name));
      if (!modelEntry) throw new Error(t('3MF 里没有找到 .model 文件'));
      const xml = parseXml(new TextDecoder('utf-8', { fatal: false }).decode(await zip.read(modelEntry)));
      const vertices = Array.from(xml.getElementsByTagName('vertex')).map((node) => [
        Number(node.getAttribute('x')) || 0,
        Number(node.getAttribute('y')) || 0,
        Number(node.getAttribute('z')) || 0,
      ]);
      const out = [];
      for (const triangle of Array.from(xml.getElementsByTagName('triangle'))) {
        for (const attribute of ['v1', 'v2', 'v3']) {
          const index = Number(triangle.getAttribute(attribute)) || 0;
          const vertex = vertices[index] || [0, 0, 0];
          out.push(vertex[0], vertex[1], vertex[2]);
        }
      }
      return { positions: new Float32Array(out), colors: null };
    };

    // Collada is XML with an indirection that is easy to get wrong: a primitive's
    // VERTEX input often points at a <vertices> block, which in turn points at the
    // <source> element holding the <float_array>. Reading the geometry is split from
    // interpreting it so the index maths can be tested without a DOM.
    const readCollada = (xml) => {
      const buckets = new Map();
      for (const node of Array.from(xml.getElementsByTagName('*'))) {
        const name = node.localName || String(node.tagName || '').split(':').pop();
        if (!buckets.has(name)) buckets.set(name, []);
        buckets.get(name).push(node);
      }
      const pick = (name) => buckets.get(name) || [];
      const directChildren = (node, name) =>
        Array.from(node.children || []).filter((child) => (child.localName || String(child.tagName || '').split(':').pop()) === name);

      const sources = new Map();
      for (const source of pick('source')) {
        const id = source.getAttribute('id');
        if (!id) continue;
        const array = directChildren(source, 'float_array')[0] || directChildren(source, 'double_array')[0] || pick('float_array').find((node) => source.contains(node));
        if (!array) continue;
        const values = (array.textContent || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((value) => Number(value) || 0);
        sources.set(id, values);
        // Exporters reference either the source id or the array id; keep both.
        const arrayId = array.getAttribute('id');
        if (arrayId && !sources.has(arrayId)) sources.set(arrayId, values);
      }

      const vertices = new Map();
      for (const block of pick('vertices')) {
        const id = block.getAttribute('id');
        if (!id) continue;
        const position = Array.from(block.getElementsByTagName('input')).find(
          (input) => String(input.getAttribute('semantic') || '').toUpperCase() === 'POSITION',
        );
        if (position) vertices.set(id, String(position.getAttribute('source') || '').replace(/^#/, ''));
      }

      const primitives = [];
      const readInputs = (node) =>
        directChildren(node, 'input').map((input) => ({
          semantic: String(input.getAttribute('semantic') || '').toUpperCase(),
          source: String(input.getAttribute('source') || '').replace(/^#/, ''),
          offset: Number(input.getAttribute('offset')) || 0,
        }));
      const readNumbers = (node) =>
        (node && node.textContent ? node.textContent : '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((value) => Number(value) || 0);

      for (const kind of ['triangles', 'polylist', 'polygons', 'tristrips', 'trifans']) {
        for (const node of pick(kind)) {
          const inputs = readInputs(node);
          const vcountNode = directChildren(node, 'vcount')[0];
          const polygons = kind === 'polygons' ? Array.from(node.getElementsByTagName('p')) : null;
          if (polygons) {
            primitives.push({
              kind,
              inputs,
              polygons: polygons.map((entry) => readNumbers(entry)),
            });
            continue;
          }
          const p = directChildren(node, 'p')[0] || node.getElementsByTagName('p')[0];
          if (!p) continue;
          primitives.push({
            kind,
            inputs,
            p: readNumbers(p),
            vcount: vcountNode ? readNumbers(vcountNode) : [],
          });
        }
      }
      return { sources, vertices, primitives };
    };

    const triangulateCollada = (model) => {
      const out = [];
      const lookup = (ref) => {
        if (model.sources.has(ref)) return model.sources.get(ref);
        const viaVertices = model.vertices.get(ref);
        if (viaVertices !== undefined) return model.sources.get(viaVertices) || null;
        return null;
      };
      for (const primitive of model.primitives) {
        const vertex = primitive.inputs.find((input) => input.semantic === 'VERTEX');
        if (!vertex) continue;
        const values = lookup(vertex.source);
        if (!values) continue;
        const step = Math.max(1, ...primitive.inputs.map((input) => input.offset + 1));
        const cornersOf = (raw, offset) => {
          // Materials and normals interleave with positions; only VERTEX is used.
          const corners = [];
          for (const corner of [0, 1, 2]) {
            const vertexIndex = raw[offset + corner * step + vertex.offset];
            corners.push([
              values[vertexIndex * 3] || 0,
              values[vertexIndex * 3 + 1] || 0,
              values[vertexIndex * 3 + 2] || 0,
            ]);
          }
          return corners;
        };
        const emit = (corners) => {
          for (const corner of corners) out.push(corner[0], corner[1], corner[2]);
        };

        if (primitive.polygons) {
          for (const polygon of primitive.polygons) {
            const points = [];
            for (let index = 0; index + step <= polygon.length; index += step) {
              const vertexIndex = polygon[index + vertex.offset];
              points.push([
                values[vertexIndex * 3] || 0,
                values[vertexIndex * 3 + 1] || 0,
                values[vertexIndex * 3 + 2] || 0,
              ]);
            }
            for (let index = 1; index + 1 < points.length; index += 1) {
              emit([points[0], points[index], points[index + 1]]);
            }
          }
          continue;
        }

        const raw = primitive.p || [];
        if (primitive.kind === 'triangles') {
          for (let index = 0; index + step * 3 <= raw.length; index += step * 3) emit(cornersOf(raw, index));
        } else if (primitive.kind === 'polylist') {
          let cursor = 0;
          for (const count of primitive.vcount) {
            const points = [];
            for (let corner = 0; corner < count; corner += 1) {
              const base = cursor + corner * step;
              const vertexIndex = raw[base + vertex.offset];
              points.push([
                values[vertexIndex * 3] || 0,
                values[vertexIndex * 3 + 1] || 0,
                values[vertexIndex * 3 + 2] || 0,
              ]);
            }
            for (let index = 1; index + 1 < points.length; index += 1) {
              emit([points[0], points[index], points[index + 1]]);
            }
            cursor += count * step;
          }
        } else {
          // tristrips / trifans: overlapping windows, with the strip flipping winding.
          const points = [];
          for (let index = 0; index + step <= raw.length; index += step) {
            const vertexIndex = raw[index + vertex.offset];
            points.push([
              values[vertexIndex * 3] || 0,
              values[vertexIndex * 3 + 1] || 0,
              values[vertexIndex * 3 + 2] || 0,
            ]);
          }
          for (let index = 0; index + 2 < points.length; index += 1) {
            emit(
              primitive.kind === 'tristrips' && index % 2 === 1
                ? [points[index + 1], points[index], points[index + 2]]
                : [points[index], points[index + 1], points[index + 2]],
            );
          }
        }
      }
      return { positions: new Float32Array(out), colors: null };
    };

    const parseCollada = (bytes) => {
      const xml = parseXml(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
      return triangulateCollada(readCollada(xml));
    };

    const loadMesh = async (bytes, extension, options) => {
      if (extension === 'stl') return { positions: await parseStl(bytes, options), colors: null };
      if (extension === 'obj') return { positions: parseObj(new TextDecoder('utf-8', { fatal: false }).decode(bytes)), colors: null };
      if (extension === 'ply') return await parsePly(bytes, options);
      if (['off', 'noff', 'coff', 'cnoff'].includes(extension)) return parseOff(bytes);
      if (extension === '3mf') return parse3mf(bytes);
      if (extension === 'dae') return parseCollada(bytes);
      return { positions: parseGltf(bytes), colors: null };
    };
