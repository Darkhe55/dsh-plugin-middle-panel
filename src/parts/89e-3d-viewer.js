
    function ModelDoc(props) {
      const { doc, sessionId } = props;
      useVersion();
      const [state, setState] = React.useState({ status: 'idle', error: '', info: '', stats: null });
      const [options, setOptions] = React.useState({ faces: true, edges: true, hiddenLine: true, fog: true, axes: true, normals: false });
      const [notice, setNotice] = React.useState('');
      const [progress, setProgress] = React.useState(0);
      // Visible render diagnostics: triangle and line counts plus the last GL error.
      const [diag, setDiag] = React.useState({ triangles: 0, lineVertices: 0, error: 0 });
      const [measure, setMeasure] = React.useState({ mode: '', points: [], result: '' });
      const measurePointsRef = React.useRef([]);
      measurePointsRef.current = measure.points;
      const diagRef = React.useRef({ triangles: 0, lineVertices: 0, error: 0 });
      const publishDiag = (patch) => {
        const next = Object.assign({}, diagRef.current, patch);
        const previous = diagRef.current;
        if (next.triangles === previous.triangles && next.lineVertices === previous.lineVertices && next.error === previous.error) return;
        diagRef.current = next;
        setDiag(next);
      };
      const canvasRef = React.useRef(null);
      const rootRef = React.useRef(null);
      const meshRef = React.useRef(null);
      const viewRef = React.useRef({ yaw: 0.72, pitch: 0.42, distance: 3, pan: [0, 0, 0], center: [0, 0, 0], radius: 1 });
      const drawRef = React.useRef(() => {});
      const repaintRef = React.useRef(() => {});
      const pickRef = React.useRef(() => null);
      // A click that ends a drag must not drop a mark on the model.
      const dragMovedRef = React.useRef(false);

      React.useEffect(() => {
        if (!sessionId) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        setState({ status: 'loading', error: '', info: '', stats: null });
        setProgress(0);
        const match = /\.([a-z0-9]+)$/i.exec(doc.path);
        const extension = match ? match[1].toLowerCase() : '';
        const commit = (built, rawPositions, fromCache) => {
          const positions = built.positions;
          meshRef.current = positions;
          const bounds = built.bounds;
          viewRef.current.center = [
            (bounds.minX + bounds.maxX) / 2,
            (bounds.minY + bounds.maxY) / 2,
            (bounds.minZ + bounds.maxZ) / 2,
          ];
          viewRef.current.radius = bounds.radius;
          viewRef.current.distance = bounds.radius / Math.tan(Math.PI / 8) + bounds.radius;
          const relocate = relocateSpotMarks(doc.path, positions, bounds.radius, {
            signal: controller.signal,
            yieldTo: (run) => setTimeout(run, 0),
          });
          if (relocate && typeof relocate.catch === 'function') relocate.catch(() => {});
          setState({
            status: 'ready',
            error: '',
            info:
              t('{count} 个三角形', { count: built.triangles.toLocaleString() }) +
              (built.reduced
                ? t('（已抽稀，原 {raw}{truncated}）', { raw: Math.floor(rawPositions.length / 9).toLocaleString(), truncated: built.truncated ? t('，已达上限截断') : '' })
                : '') +
              (fromCache ? t('（缓存）') : '') +
              (built.stats.watertightSkipped ? t(' · 封闭性分析中') : ''),
            stats: {
              triangles: built.triangles,
              vertices: positions.length / 3,
              size: bounds.size,
              area: built.stats.area,
              volume: built.stats.volume,
              watertight: built.stats.watertight,
              watertightSkipped: built.stats.watertightSkipped,
            },
          });
        };

        const run = async () => {
          count('modelTasks', 1);
          try {
            const info = await readFileInfo(sessionId, doc.path, controller.signal);
            const key = meshCacheKey(sessionId, doc.path, info);
            const cached = meshCacheGet(key);
            let rawPositions = null;
            let mesh = null;
            if (cached) {
              rawPositions = cached.positions;
            } else {
              const budget = modelBudgetCheck(info, doc.path);
              if (!budget.ok) {
                // The message names the budget and the estimate, so a real-file test does
                // not have to guess why a model was refused.
                recordModelBudget({ path: doc.path, refused: budget.reason, size: budget.size, limit: budget.limit, estimatedTriangles: budget.estimatedTriangles });
                throw new Error(budget.message);
              }
              let bytes = await readBytesFile(sessionId, doc.path, controller.signal);
              if (cancelled || !bytes) return;
              mesh = await loadMesh(bytes, extension, {
                signal: controller.signal,
                onProgress: (fraction) => {
                  if (!cancelled) setProgress(fraction);
                },
              });
              // The raw bytes are dead once parsing finished; drop them before the sliced
              // pipeline allocates its own arrays.
              bytes = null;
              if (cancelled || controller.signal.aborted) return;
              rawPositions = mesh.positions;
            }
            if (!rawPositions || rawPositions.length < 9) {
              throw new Error(
                mesh && mesh.points ? t('这是点云数据，三维面片查看器暂不显示') : t('没有解析到三角形，可能格式不受支持或模型为空'),
              );
            }
            const built = await buildModelPreview(rawPositions, {
              signal: controller.signal,
              onStage: (stage) => {
                if (!cancelled) setProgress(stage === 'decimate' ? 0.5 : 0.8);
              },
            });
            // A cancelled or superseded run must not touch state, meshRef, the cache or marks.
            if (!built || built.cancelled || cancelled || controller.signal.aborted) return;
            meshCacheSet(key, { positions: built.positions, colors: mesh ? mesh.colors : null });
            commit(built, rawPositions, Boolean(cached));
            recordModelBudget({
              path: doc.path,
              refused: '',
              size: info && info.size ? info.size : 0,
              estimatedTriangles: estimateTriangles(info && info.size),
              triangles: built.triangles,
              rawTriangles: Math.floor(rawPositions.length / 9),
              decimated: built.reduced,
              truncated: built.truncated,
              watertight: built.stats.watertightSkipped ? 'analyzing' : built.stats.watertight,
              fromCache: Boolean(cached),
            });
            // Skipped for size in the foreground: try again in the background, where a
            // larger budget and a wall-clock ceiling cannot delay the first frame.
            if (built.stats.watertightSkipped && built.stats.watertightReason === 'triangles') {
              const positionsForCheck = built.positions;
              count('analysisTasks', 1);
              analyzeWatertightInBackground(positionsForCheck, { signal: controller.signal })
                .then((closed) => {
                  if (cancelled || controller.signal.aborted) return;
                  if (!closed || closed.skipped || typeof closed.watertight !== 'boolean') return;
                  setState((previous) =>
                    previous.status === 'ready' && previous.stats
                      ? Object.assign({}, previous, {
                          stats: Object.assign({}, previous.stats, {
                            watertight: closed.watertight,
                            watertightSkipped: false,
                          }),
                        })
                      : previous,
                  );
                })
                .catch(() => {})
                .finally(() => count('analysisTasks', -1));
            }
          } finally {
            count('modelTasks', -1);
          }
        };

        run().catch((error) => {
          if (cancelled || controller.signal.aborted) return;
          setState({ status: 'failed', error: errText(error), info: '', stats: null });
        });
        return () => {
          cancelled = true;
          controller.abort();
          setProgress(0);
        };
      }, [doc.path, sessionId]);

      React.useEffect(() => {
        if (state.status !== 'ready') return undefined;
        const canvas = canvasRef.current;
        const positions = meshRef.current;
        if (!canvas || !positions) return undefined;
        const gl = canvas.getContext('webgl', { antialias: true, alpha: true });
        if (gl) count('webglContexts', 1);
        if (!gl) {
          setState((previous) => Object.assign({}, previous, { status: 'failed', error: t('当前环境不支持 WebGL') }));
          return undefined;
        }
        // Vertex array state lives on the context, not on the program, and this
        // effect is rebuilt on every option change. Start from a clean slate so a
        // stale array cannot point at a buffer the previous run deleted.
        try {
          const maxAttributes = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8;
          for (let index = 0; index < maxAttributes; index += 1) gl.disableVertexAttribArray(index);
        } catch {
          /* best effort */
        }

        // GPU objects are owned by this effect and deleted in its cleanup. Without the
        // bookkeeping, every option change leaked two programs and their shaders.
        const createdShaders = [];
        const createdPrograms = [];
        const compile = (type, source) => {
          const shader = gl.createShader(type);
          createdShaders.push(shader);
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || t('着色器编译失败'));
          return shader;
        };
        const link = (vertexSource, fragmentSource) => {
          const program = gl.createProgram();
          createdPrograms.push(program);
          gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
          gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || t('程序链接失败'));
          return program;
        };

        // Blinn-Phong: a key light, a dimmer back fill, and optional distance fog.
        const solid = link(
          'attribute vec3 aPosition;attribute vec3 aNormal;uniform mat4 uMvp;uniform mat4 uView;uniform mat4 uModel;' +
            'varying vec3 vNormal;varying vec3 vEye;varying float vDepth;' +
            'void main(){vec4 world=uModel*vec4(aPosition,1.0);vec4 eye=uView*world;vNormal=normalize(mat3(uModel)*aNormal);' +
            'vEye=normalize(-eye.xyz);vDepth=length(eye.xyz);gl_Position=uMvp*vec4(aPosition,1.0);}',
          'precision mediump float;varying vec3 vNormal;varying vec3 vEye;varying float vDepth;' +
            'uniform vec3 uColor;uniform float uFog;uniform float uFar;uniform float uNormalView;uniform float uDim;' +
            'void main(){vec3 n=normalize(vNormal);if(!gl_FrontFacing)n=-n;' +
            'if(uNormalView>0.5){gl_FragColor=vec4(n*0.5+0.5,1.0);return;}' +
            'vec3 key=normalize(vec3(0.45,0.72,0.55));vec3 fill=normalize(vec3(-0.55,-0.25,-0.6));' +
            'float keyDiff=max(dot(n,key),0.0);float fillDiff=max(dot(n,fill),0.0)*0.35;' +
            'vec3 halfKey=normalize(key+vEye);float spec=pow(max(dot(n,halfKey),0.0),48.0)*0.35;' +
            'vec3 base=uColor*(0.18+0.82*keyDiff+fillDiff)+vec3(spec);' +
            'float fog=uFog>0.5?clamp((vDepth-uFar*0.55)/(uFar*0.75),0.0,0.85):0.0;' +
            'vec3 shaded=mix(base,vec3(0.09,0.11,0.14),fog);' +
            // uDim fades everything that is not the spotlit triangle.
            'gl_FragColor=vec4(shaded,1.0);' +
            'gl_FragColor.a=mix(1.0,0.16,uDim);' +
            'gl_FragColor.rgb*=mix(1.0,0.55,uDim);}',
        );
        const lines = link(
          'attribute vec3 aPosition;uniform mat4 uMvp;void main(){gl_Position=uMvp*vec4(aPosition,1.0);}',
          'precision mediump float;uniform vec3 uColor;void main(){gl_FragColor=vec4(uColor,1.0);}',
        );

        const data = withNormals(positions);
        const solidBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, solidBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const solidCount = data.length / 6;

        // Edges are drawn as a plain vertex list: 32-bit indices need
        // OES_element_index_uint, and without it drawElements failed silently,
        // which is exactly why the wireframe button blanked the model.
        // The list costs 72 bytes per triangle, so it is only built when edges are
        // actually visible; a shaded 800k-triangle model would otherwise hold 57 MB
        // of lines that no one can see.
        const triangleCount = solidCount / 3;
        const wantsLines = options.edges && (!options.faces || triangleCount <= 400000);
        let lineBuffer = null;
        let lineVertexCount = 0;
        if (wantsLines) {
          lineBuffer = gl.createBuffer();
          lineVertexCount = solidCount * 2;
          const lines = new Float32Array(solidCount * 2 * 3);
          let write = 0;
          for (let triangle = 0; triangle < triangleCount; triangle += 1) {
            const base = triangle * 3;
            for (const [from, to] of [[0, 1], [1, 2], [2, 0]]) {
              for (const corner of [from, to]) {
                const at = (base + corner) * 6;
                lines[write] = data[at];
                lines[write + 1] = data[at + 1];
                lines[write + 2] = data[at + 2];
                write += 3;
              }
            }
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
        }
        publishDiag({ triangles: triangleCount, lineVertices: lineVertexCount, error: 0 });
        // One reusable buffer for the axis overlay: allocating per frame made
        // every orbit step leave garbage behind.
        const axisBuffer = gl.createBuffer();

        const uniforms = {
          solid: {
            mvp: gl.getUniformLocation(solid, 'uMvp'),
            view: gl.getUniformLocation(solid, 'uView'),
            model: gl.getUniformLocation(solid, 'uModel'),
            color: gl.getUniformLocation(solid, 'uColor'),
            fog: gl.getUniformLocation(solid, 'uFog'),
            far: gl.getUniformLocation(solid, 'uFar'),
            normals: gl.getUniformLocation(solid, 'uNormalView'),
            dim: gl.getUniformLocation(solid, 'uDim'),
          },
          lines: { mvp: gl.getUniformLocation(lines, 'uMvp'), color: gl.getUniformLocation(lines, 'uColor') },
        };
        const attributes = {
          solid: { position: gl.getAttribLocation(solid, 'aPosition'), normal: gl.getAttribLocation(solid, 'aNormal') },
          lines: { position: gl.getAttribLocation(lines, 'aPosition') },
        };
        const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

        const render = () => {
          // Past 2x the extra pixels cost fill rate without looking better, and a large
          // canvas at 3x is a real memory hit on integrated GPUs.
          const dpr = window.devicePixelRatio || 1;
          const width = canvas.clientWidth || 1;
          const height = canvas.clientHeight || 1;
          const budget = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height));
          const ratio = Math.max(0.5, Math.min(2, dpr, budget));
          if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
            // Backing-store pixels are the number that actually costs GPU memory.
            count('canvasPixels', canvas.width * canvas.height - (counters.canvasPixels || 0));
          }
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST);
          // Double-sided on purpose: winding differs between OBJ/PLY/OFF writers,
          // and culling a reversed file made the whole model vanish.
          gl.disable(gl.CULL_FACE);
          const view = viewRef.current;
          const center = view.center;
          const distance = view.distance;
          const pan = view.pan || [0, 0, 0];
          const target = [center[0] + pan[0], center[1] + pan[1], center[2] + pan[2]];
          const eye = [
            target[0] + distance * Math.cos(view.pitch) * Math.sin(view.yaw),
            target[1] + distance * Math.sin(view.pitch),
            target[2] + distance * Math.cos(view.pitch) * Math.cos(view.yaw),
          ];
          const projection = perspective(Math.PI / 4, width / height, distance / 500, distance * 40);
          const camera = lookAt(eye, target, [0, 1, 0]);
          const mvp = multiplyMatrix(new Float32Array(projection), camera);
          // Hovering a triangle mark spotlights it: everything else fades towards the
          // page background instead of merely keeping its own colour.
          const spotMark = hoveredMarkFor(doc.path);
          const spotTriangle = spotMark && spotMark.kind === 'spot' && typeof spotMark.triangle === 'number' ? spotMark.triangle : -1;
          const dimming = spotTriangle >= 0;



          if (options.faces) {
            gl.useProgram(solid);
            gl.bindBuffer(gl.ARRAY_BUFFER, solidBuffer);
            gl.enableVertexAttribArray(attributes.solid.position);
            gl.vertexAttribPointer(attributes.solid.position, 3, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(attributes.solid.normal);
            gl.vertexAttribPointer(attributes.solid.normal, 3, gl.FLOAT, false, 24, 12);
            gl.uniformMatrix4fv(uniforms.solid.mvp, false, mvp);
            gl.uniformMatrix4fv(uniforms.solid.view, false, camera);
            gl.uniformMatrix4fv(uniforms.solid.model, false, identity);
            gl.uniform3f(uniforms.solid.color, 0.62, 0.72, 0.9);
            gl.uniform1f(uniforms.solid.fog, options.fog ? 1 : 0);
            gl.uniform1f(uniforms.solid.far, distance);
            gl.uniform1f(uniforms.solid.normals, options.normals ? 1 : 0);
            gl.uniform1f(uniforms.solid.dim, dimming ? 1 : 0);
            if (dimming) {
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
              gl.depthMask(false);
            }
            gl.drawArrays(gl.TRIANGLES, 0, solidCount);
            if (dimming) {
              gl.depthMask(true);
              gl.disable(gl.BLEND);
            }
            // Leave the normal array off: an enabled array whose buffer is later
            // deleted makes every following draw fail with INVALID_OPERATION, which
            // is what blanked the wireframe once faces were switched off.
            if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
          }

          if (options.edges && lineBuffer) {
            // Pure wireframe can either hide occluded edges (default) or show the
            // whole cage through the model, which is the usual "see-through" view.
            const seeThrough = !options.faces && !options.hiddenLine;
            if (seeThrough) gl.disable(gl.DEPTH_TEST);
            // Edges sit exactly on the surface, so LESS would reject every one of
            // them when faces are drawn; LEQUAL lets coincident lines through.
            gl.depthFunc(gl.LEQUAL);
            gl.useProgram(lines);
            gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
            gl.enableVertexAttribArray(attributes.lines.position);
            gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
            gl.uniformMatrix4fv(uniforms.lines.mvp, false, mvp);
            const edgeFade = dimming ? 0.35 : 1;
            gl.uniform3f(
              uniforms.lines.color,
              (options.faces ? 0.28 : 0.72) * edgeFade,
              (options.faces ? 0.34 : 0.82) * edgeFade,
              1.0 * edgeFade,
            );
            gl.drawArrays(gl.LINES, 0, lineVertexCount);
            if (seeThrough) gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
          }

          if (options.axes) {
            // Bind the line program explicitly: with edges off it is not current,
            // and setting its uniforms while another program runs is INVALID_OPERATION.
            gl.useProgram(lines);
            const origin = new Float32Array([target[0], target[1], target[2]]);
            const size = view.radius * 1.35;
            const axes = new Float32Array([
              origin[0], origin[1], origin[2], origin[0] + size, origin[1], origin[2],
              origin[0], origin[1], origin[2], origin[0], origin[1] + size, origin[2],
              origin[0], origin[1], origin[2], origin[0], origin[1], origin[2] + size,
            ]);
            const axisBufferLocal = axisBuffer;
            gl.bindBuffer(gl.ARRAY_BUFFER, axisBufferLocal);
            gl.bufferData(gl.ARRAY_BUFFER, axes, gl.STREAM_DRAW);
            gl.enableVertexAttribArray(attributes.lines.position);
            gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
            gl.uniform3f(uniforms.lines.color, 0.9, 0.42, 0.42);
            gl.drawArrays(gl.LINES, 0, 2);
            gl.uniform3f(uniforms.lines.color, 0.42, 0.85, 0.5);
            gl.drawArrays(gl.LINES, 2, 2);
            gl.uniform3f(uniforms.lines.color, 0.42, 0.62, 0.95);
            gl.drawArrays(gl.LINES, 4, 2);
          }

          // Measurement overlay: segments between picked points plus a small cross
          // at each point, drawn with the same line program as the axes.
          const measurePoints = measurePointsRef.current;
          if (measurePoints.length) {
            const marks = [];
            for (let index = 0; index + 1 < measurePoints.length; index += 1) {
              marks.push(...measurePoints[index], ...measurePoints[index + 1]);
            }
            const arm = view.radius * 0.035;
            for (const point of measurePoints) {
              marks.push(point[0] - arm, point[1], point[2], point[0] + arm, point[1], point[2]);
              marks.push(point[0], point[1] - arm, point[2], point[0], point[1] + arm, point[2]);
              marks.push(point[0], point[1], point[2] - arm, point[0], point[1], point[2] + arm);
            }
            gl.useProgram(lines);
            gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(marks), gl.STREAM_DRAW);
            gl.enableVertexAttribArray(attributes.lines.position);
            gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
            gl.depthFunc(gl.LEQUAL);
            gl.uniform3f(uniforms.lines.color, 0.98, 0.62, 0.16);
            gl.drawArrays(gl.LINES, 0, marks.length / 3);
            gl.depthFunc(gl.LESS);
          }

          if (spotTriangle >= 0) {
            const start = spotTriangle * 9;
            if (start >= 0 && start + 8 < positions.length) {
              const outline = new Float32Array([
                positions[start], positions[start + 1], positions[start + 2],
                positions[start + 3], positions[start + 4], positions[start + 5],
                positions[start + 6], positions[start + 7], positions[start + 8],
              ]);
              // Filled face first, so the live triangle is unmistakable even when the
              // rest of the model is faded to a ghost.
              if (options.faces) {
                gl.useProgram(solid);
                gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, outline, gl.STREAM_DRAW);
                gl.enableVertexAttribArray(attributes.solid.position);
                gl.vertexAttribPointer(attributes.solid.position, 3, gl.FLOAT, false, 12, 0);
                if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
                gl.uniformMatrix4fv(uniforms.solid.mvp, false, mvp);
                gl.uniformMatrix4fv(uniforms.solid.view, false, camera);
                gl.uniformMatrix4fv(uniforms.solid.model, false, identity);
                gl.uniform3f(uniforms.solid.color, 1.0, 0.78, 0.24);
                gl.uniform1f(uniforms.solid.fog, 0);
                gl.uniform1f(uniforms.solid.far, distance);
                gl.uniform1f(uniforms.solid.normals, 0);
                gl.uniform1f(uniforms.solid.dim, 0);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.depthMask(true);
                gl.disable(gl.BLEND);
              }
              gl.useProgram(lines);
              gl.bindBuffer(gl.ARRAY_BUFFER, axisBuffer);
              gl.bufferData(gl.ARRAY_BUFFER, outline, gl.STREAM_DRAW);
              gl.enableVertexAttribArray(attributes.lines.position);
              gl.vertexAttribPointer(attributes.lines.position, 3, gl.FLOAT, false, 12, 0);
              gl.depthFunc(gl.LEQUAL);
              gl.uniform3f(uniforms.lines.color, 1.0, 0.78, 0.24);
              gl.drawArrays(gl.LINE_LOOP, 0, 3);
              gl.depthFunc(gl.LESS);
            }
          }
          publishDiag({ error: gl.getError() });
        };
        drawRef.current = render;

        // A hovered mark only changes the overlay, so repaint without rebuilding.
        const repaint = () => {
          if (drawRef.current) drawRef.current();
        };
        repaintRef.current = repaint;

        // Click picking: build a ray through the clicked pixel and take the
        // nearest triangle hit, so a model can be annotated like any other file.
        pickRef.current = (clientX, clientY) => {
          const soup = meshRef.current;
          if (!soup) return null;
          const rect = canvas.getBoundingClientRect();
          const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
          const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
          const view = viewRef.current;
          const basis = cameraBasis(view);
          const tanHalf = Math.tan(Math.PI / 8);
          const aspect = rect.width / Math.max(1, rect.height);
          const dir = [
            basis.forward[0] + basis.right[0] * ndcX * tanHalf * aspect + basis.up[0] * ndcY * tanHalf,
            basis.forward[1] + basis.right[1] * ndcX * tanHalf * aspect + basis.up[1] * ndcY * tanHalf,
            basis.forward[2] + basis.right[2] * ndcX * tanHalf * aspect + basis.up[2] * ndcY * tanHalf,
          ];
          const length = Math.hypot(dir[0], dir[1], dir[2]) || 1;
          dir[0] /= length;
          dir[1] /= length;
          dir[2] /= length;
          const pan = view.pan || [0, 0, 0];
          const target = [view.center[0] + pan[0], view.center[1] + pan[1], view.center[2] + pan[2]];
          const origin = [
            target[0] + view.distance * Math.cos(view.pitch) * Math.sin(view.yaw),
            target[1] + view.distance * Math.sin(view.pitch),
            target[2] + view.distance * Math.cos(view.pitch) * Math.cos(view.yaw),
          ];
          let best = Infinity;
          let bestTriangle = -1;
          let bestPoint = null;
          for (let at = 0; at + 8 < soup.length; at += 9) {
            const ax = soup[at], ay = soup[at + 1], az = soup[at + 2];
            const bx = soup[at + 3], by = soup[at + 4], bz = soup[at + 5];
            const cx = soup[at + 6], cy = soup[at + 7], cz = soup[at + 8];
            const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
            const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
            const px = dir[1] * e2z - dir[2] * e2y;
            const py = dir[2] * e2x - dir[0] * e2z;
            const pz = dir[0] * e2y - dir[1] * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (Math.abs(det) < 1e-9) continue;
            const inv = 1 / det;
            const tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
            const u = (tx * px + ty * py + tz * pz) * inv;
            if (u < 0 || u > 1) continue;
            const qx = ty * e1z - tz * e1y;
            const qy = tz * e1x - tx * e1z;
            const qz = tx * e1y - ty * e1x;
            const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
            if (v < 0 || u + v > 1) continue;
            const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
            if (distance > 1e-6 && distance < best) {
              best = distance;
              bestTriangle = at / 9;
              bestPoint = [origin[0] + dir[0] * distance, origin[1] + dir[1] * distance, origin[2] + dir[2] * distance];
            }
          }
          if (bestTriangle < 0) return null;
          return { triangle: bestTriangle, point: bestPoint };
        };

        // Pan moves the target along the camera's screen axes, not world X/Y.
        const cameraBasis = (view) => {
          const dir = [
            Math.cos(view.pitch) * Math.sin(view.yaw),
            Math.sin(view.pitch),
            Math.cos(view.pitch) * Math.cos(view.yaw),
          ];
          const forward = [-dir[0], -dir[1], -dir[2]];
          const rightRaw = [-forward[2], 0, forward[0]];
          const rightLength = Math.hypot(rightRaw[0], rightRaw[1], rightRaw[2]) || 1;
          const right = [rightRaw[0] / rightLength, rightRaw[1] / rightLength, rightRaw[2] / rightLength];
          const up = [
            right[1] * forward[2] - right[2] * forward[1],
            right[2] * forward[0] - right[0] * forward[2],
            right[0] * forward[1] - right[1] * forward[0],
          ];
          return { right, up, forward };
        };
        const panBy = (view, rightAmount, upAmount) => {
          const basis = cameraBasis(view);
          if (!view.pan) view.pan = [0, 0, 0];
          for (let axis = 0; axis < 3; axis += 1) {
            view.pan[axis] += basis.right[axis] * rightAmount + basis.up[axis] * upAmount;
          }
        };

        let dragging = 0;
        let lastX = 0;
        let lastY = 0;
        const onDown = (event) => {
          dragging = event.button === 0 && !event.shiftKey ? 1 : 2;
          lastX = event.clientX;
          lastY = event.clientY;
          dragMovedRef.current = false;
          canvas.setPointerCapture(event.pointerId);
        };
        const onMove = (event) => {
          if (!dragging) return;
          const view = viewRef.current;
          const deltaX = event.clientX - lastX;
          const deltaY = event.clientY - lastY;
          lastX = event.clientX;
          lastY = event.clientY;
          if (Math.abs(deltaX) + Math.abs(deltaY) > 2) dragMovedRef.current = true;
          if (dragging === 2) {
            const scale = view.distance * 0.0016;
            panBy(view, -deltaX * scale, deltaY * scale);
          } else {
            view.yaw -= deltaX * 0.01;
            view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + deltaY * 0.01));
          }
          render();
        };
        const onUp = () => {
          dragging = 0;
        };
        const onWheel = (event) => {
          event.preventDefault();
          const view = viewRef.current;
          const rect = canvas.getBoundingClientRect();
          const nx = (event.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
          const ny = (event.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
          const factor = 1 + Math.sign(event.deltaY) * 0.12;
          // Keep the point under the cursor roughly fixed while zooming.
          const shift = view.distance * (factor - 1) * 0.55;
          panBy(view, nx * shift, -ny * shift);
          view.distance = Math.max(view.radius * 0.05, Math.min(view.radius * 400, view.distance * factor));
          render();
        };
        const onDoubleClick = (event) => {
          const view = viewRef.current;
          const rect = canvas.getBoundingClientRect();
          const nx = (event.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
          const ny = (event.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
          panBy(view, nx * view.distance, -ny * view.distance);
          view.distance = Math.max(view.radius * 0.1, view.distance * 0.72);
          render();
        };
        const onContext = (event) => event.preventDefault();

        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointermove', onMove);
        canvas.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointercancel', onUp);
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('dblclick', onDoubleClick);
        canvas.addEventListener('contextmenu', onContext);
        const observer = typeof ResizeObserver === 'function' ? makeObserver(ResizeObserver, () => render()) : null;
        if (observer) observer.observe(canvas);
        render();
        return () => {
          canvas.removeEventListener('pointerdown', onDown);
          canvas.removeEventListener('pointermove', onMove);
          canvas.removeEventListener('pointerup', onUp);
          canvas.removeEventListener('pointercancel', onUp);
          canvas.removeEventListener('wheel', onWheel);
          canvas.removeEventListener('dblclick', onDoubleClick);
          canvas.removeEventListener('contextmenu', onContext);
          if (observer) observer.disconnect();
          if (attributes.solid.normal >= 0) gl.disableVertexAttribArray(attributes.solid.normal);
          if (attributes.solid.position >= 0) gl.disableVertexAttribArray(attributes.solid.position);
          if (attributes.lines.position >= 0) gl.disableVertexAttribArray(attributes.lines.position);
          gl.deleteBuffer(solidBuffer);
          if (lineBuffer) gl.deleteBuffer(lineBuffer);
          gl.deleteBuffer(axisBuffer);
          // Programs and their shaders belong to this effect too; detach and delete them.
          for (const program of createdPrograms) {
            try {
              gl.deleteProgram(program);
            } catch {
              /* context may already be gone */
            }
          }
          for (const shader of createdShaders) {
            try {
              gl.deleteShader(shader);
            } catch {
              /* context may already be gone */
            }
          }
          // The canvas is unmounted with the panel, so its backing store is released by
          // the DOM; the context itself is reused on re-render and must not be lost here.
        };
      }, [state.status, options, doc.path]);

      // F resets the camera, Shift+F frames the model again, 1-7 pick a view.
      React.useEffect(() => {
        const PRESETS = {
          '1': [0, 0],
          '2': [Math.PI, 0],
          '3': [Math.PI / 2, 0],
          '4': [-Math.PI / 2, 0],
          '5': [0, 1.5],
          '6': [0, -1.5],
          '7': [0.72, 0.42],
        };
        const onKey = (event) => {
          if (!ownsKeyboard(event, rootRef.current)) return;
          const view = viewRef.current;
          if (Object.prototype.hasOwnProperty.call(PRESETS, event.key)) {
            event.preventDefault();
            view.yaw = PRESETS[event.key][0];
            view.pitch = PRESETS[event.key][1];
            view.pan = [0, 0, 0];
            
            view.distance = view.radius / Math.tan(Math.PI / 8) + view.radius;
            drawRef.current();
            return;
          }
          if (event.key !== 'f' && event.key !== 'F') return;
          event.preventDefault();
          view.pan = [0, 0, 0];
          
          if (event.shiftKey) {
            view.yaw = 0.72;
            view.pitch = 0.42;
          }
          view.distance = view.radius / Math.tan(Math.PI / 8) + view.radius;
          drawRef.current();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      const hoverToken = useHoverMark(doc.path);
      React.useEffect(() => {
        repaintRef.current();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hoverToken && hoverToken.id]);


      if (state.status === 'failed') return h('div', { className: 'dshcv-empty' }, h('div', null, t('无法预览该模型')), h('div', null, state.error));
      const stats = state.stats;
      const toggle = (key) => setOptions((previous) => Object.assign({}, previous, { [key]: !previous[key] }));
      return h(
        'div',
        { ref: rootRef, style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { className: 'dshcv-tools' },
          h('span', { className: 'dshcv-msg' }, state.status === 'ready' ? state.info : t('解析模型…')),
          state.status === 'loading' && progress > 0 ? h('span', { className: 'dshcv-msg' }, Math.round(progress * 100) + '%') : null,
          stats
            ? h(
                'span',
                { className: 'dshcv-msg', title: t('包围盒尺寸 / 表面积 / 体积 / 封闭性') },
                t('尺寸 {size} · 面积 {area} · 体积 {volume}{closed} · 顶点 {vertices}', {
                  size: stats.size.map((value) => value.toFixed(2)).join(' × '),
                  area: stats.area.toFixed(2),
                  volume: stats.volume.toFixed(2),
                  closed: stats.watertight === null ? (stats.watertightSkipped ? t(' · 封闭性未分析') : '') : stats.watertight ? t(' · 封闭') : t(' · 有破面'),
                  vertices: stats.vertices.toLocaleString(),
                }),
              )
            : null,
h(
            'button',
            {
              type: 'button',
              className: 'dshcv-btn dshcv-more',
              title: t('显示全部工具'),
              onClick: (event) => {
                const row = event.currentTarget.parentElement;
                if (row) row.classList.toggle('dshcv-expanded');
              },
            },
            '⋯',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-toggle',
              'aria-pressed': options.faces ? 'true' : 'false',
              title: t('显示实体面（关掉后只看线框）'),
              onClick: () => toggle('faces'),
            },
            t('面'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-toggle',
              'aria-pressed': options.edges ? 'true' : 'false',
              title: t('显示三角边'),
              onClick: () => toggle('edges'),
            },
            t('边'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcv-toggle',
              'aria-pressed': options.hiddenLine ? 'true' : 'false',
              disabled: options.faces,
              title: options.faces ? t('仅在线框模式下可用：隐藏被面挡住的边') : t('隐藏被挡住的边（关闭则透视显示整个线架）'),
              onClick: () => toggle('hiddenLine'),
            },
            t('消隐'),
          ),
          // Exclusive modes read better as one segmented control than as two switches.
          h(
            'div',
            { className: 'dshcv-seg', role: 'group', 'aria-label': t('测量模式') },
            h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'aria-pressed': measure.mode === 'distance' ? 'true' : 'false',
                title: t('点两处测量距离'),
                onClick: () => setMeasure({ mode: measure.mode === 'distance' ? '' : 'distance', points: [], result: '' }),
              },
              t('测距'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dshcv-btn',
                'aria-pressed': measure.mode === 'angle' ? 'true' : 'false',
                title: t('点三处测量夹角（中间点为顶点）'),
                onClick: () => setMeasure({ mode: measure.mode === 'angle' ? '' : 'angle', points: [], result: '' }),
              },
              t('测角'),
            ),
          ),
          measure.result
            ? h(
                'span',
                { className: 'dshcv-msg', title: t('数值来自点击位置的世界坐标') },
                measure.result,
              )
            : null,
          measure.points.length
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshcv-btn',
                  onClick: () =>
                    addMark({
                      kind: 'spot',
                      path: doc.path,
                      label: measure.result || t('测量'),
                      quote: measure.points.map((point) => point.map((value) => value.toFixed(3)).join(', ')).join('  →  '),
                    }),
                },
                t('标注测量'),
              )
            : null,
          measure.points.length
            ? h('button', { type: 'button', className: 'dshcv-btn', 'data-kind': 'quiet', onClick: () => setMeasure({ mode: measure.mode, points: [], result: '' }) }, '清除测量')
            : null,
          h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.normals ? 'true' : 'false', title: t('按法线方向着色'), onClick: () => toggle('normals') }, t('法线')),
          h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.fog ? 'true' : 'false', title: t('远近雾化'), onClick: () => toggle('fog') }, t('雾')),
          h('button', { type: 'button', className: 'dshcv-toggle dshcv-opt', 'aria-pressed': options.axes ? 'true' : 'false', title: t('显示世界坐标轴'), onClick: () => toggle('axes') }, t('坐标轴')),
          diag.error
            ? h(
                'span',
                {
                  className: 'dshcv-msg',
                  style: { color: 'var(--dsw-alias-warning,#c28b00)' },
                  title: t('WebGL 调用出错，画面可能不完整；按 ? 打开帮助可查看渲染计数'),
                },
                'GL ' + diag.error,
              )
            : debugRender()
              ? h(
                  'span',
                  { className: 'dshcv-msg', title: t('三角形数 · 线顶点数（调试）') },
                  '△ ' + diag.triangles.toLocaleString() + ' · ‖ ' + diag.lineVertices.toLocaleString(),
                )
              : null,
          options.edges && options.faces && diag.lineVertices === 0 && diag.triangles > 0
            ? h('span', { className: 'dshcv-msg', title: t('面数超过 40 万时不生成描边，切到线框仍会显示全部边') }, t('描边已省略'))
            : null,
          notice ? h('span', { className: 'dshcv-msg' }, notice) : null,
        ),
        h('div', { className: 'dshcv-3dwrap' }, h('canvas', {
          ref: canvasRef,
          className: 'dshcv-canvas3d',
          onClick: (event) => {
            if (dragMovedRef.current) return;
            const hit = pickRef.current(event.clientX, event.clientY);
            if (!hit) return;
            // While measuring, a click contributes a point instead of a triangle mark.
            if (measure.mode) {
              const cap = measure.mode === 'angle' ? 3 : 2;
              const points = measure.points.concat([hit.point]).slice(-cap);
              setMeasure({ mode: measure.mode, points, result: describeMeasure(measure.mode, points) });
              repaintRef.current();
              return;
            }
            // A triangle index alone means nothing outside this exact file version, so
            // the mark carries the face itself: three corners, normal, area and a coarse
            // place in the bounding box.
            const soup = meshRef.current;
            const base = hit.triangle * 9;
            const details = { triangle: hit.triangle };
            if (soup && base >= 0 && base + 8 < soup.length) {
              const corner = (offset) => [soup[base + offset * 3], soup[base + offset * 3 + 1], soup[base + offset * 3 + 2]];
              const corners = [corner(0), corner(1), corner(2)];
              const edgeA = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
              const edgeB = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
              const cross = [
                edgeA[1] * edgeB[2] - edgeA[2] * edgeB[1],
                edgeA[2] * edgeB[0] - edgeA[0] * edgeB[2],
                edgeA[0] * edgeB[1] - edgeA[1] * edgeB[0],
              ];
              const length = Math.hypot(cross[0], cross[1], cross[2]);
              const centroid = [
                (corners[0][0] + corners[1][0] + corners[2][0]) / 3,
                (corners[0][1] + corners[1][1] + corners[2][1]) / 3,
                (corners[0][2] + corners[1][2] + corners[2][2]) / 3,
              ];
              const middle = viewRef.current.center;
              const span = Math.max(1e-6, viewRef.current.radius || 1);
              const side = (value, axis) => {
                const delta = value - middle[axis];
                return delta < -span * 0.18 ? -1 : delta > span * 0.18 ? 1 : 0;
              };
              const axisWord = (() => {
                const x = [t('左'), t('中'), t('右')][side(centroid[0], 0) + 1];
                const y = [t('下'), t('中'), t('上')][side(centroid[1], 1) + 1];
                const z = [t('后'), t('中'), t('前')][side(centroid[2], 2) + 1];
                return x + '·' + y + '·' + z;
              })();
              Object.assign(details, {
                vertices: corners.map((point) => point.map((value) => Math.round(value * 1000) / 1000)),
                normal: length > 0 ? cross.map((value) => Math.round((value / length) * 1000) / 1000) : [0, 0, 1],
                area: Math.round((length / 2) * 10000) / 10000,
                centroid: centroid.map((value) => Math.round(value * 1000) / 1000),
                place: axisWord,
                triangles: Math.round(soup.length / 9),
              });
            }
            addMark({
              kind: 'spot',
              path: doc.path,
              label: t('三角面 #{triangle}{faces}', { triangle: hit.triangle, faces: details.triangles ? t('（共 {count} 面）', { count: details.triangles.toLocaleString() }) : '' }),
              quote: hit.point.map((value) => value.toFixed(3)).join(', '),
              ...details,
            });
          },
        })),
        h('div', { className: 'dshcv-tools' }, h('span', { className: 'dshcv-msg' }, t('左键旋转 · 右键/Shift 拖动平移 · 滚轮缩放 · 双击居中 · 1-5 前/后/右/左/顶 · 6 底 · 7 等轴测 · F 复位'))),
      );
    }
