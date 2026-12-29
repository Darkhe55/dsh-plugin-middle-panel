
    // ---------------- 3d models: triangle soup in, WebGL out ----------------
    const parseStl = async (bytes, options) => {
      if (bytes.length >= 84) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const declared = view.getUint32(80, true);
        if (declared > 0 && 84 + declared * 50 === bytes.length) {
          const positions = new Float32Array(declared * 9);
          let at = 84 + 12;
          const chunk = 50000;
          for (let index = 0; index < declared; index += 1) {
            for (let corner = 0; corner < 9; corner += 1) positions[index * 9 + corner] = view.getFloat32(at + corner * 4, true);
            at += 50;
            if (index % chunk === chunk - 1) {
              checkAbort(options);
              reportProgress(options, index / declared);
              await yieldFrame();
            }
          }
          return positions;
        }
      }
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const found = [];
      const pattern = /vertex\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)/g;
      let match;
      let seen = 0;
      while ((match = pattern.exec(text))) {
        found.push(Number(match[1]), Number(match[2]), Number(match[3]));
        seen += 1;
        if (seen % 100000 === 0) {
          checkAbort(options);
          reportProgress(options, match.index / Math.max(1, text.length));
          await yieldFrame();
        }
      }
      return new Float32Array(found);
    };

    const parseObj = (text) => {
      const vertices = [];
      const triangles = [];
      for (const rawLine of String(text || '').split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('v ')) {
          const parts = line.split(/\s+/);
          vertices.push(Number(parts[1]) || 0, Number(parts[2]) || 0, Number(parts[3]) || 0);
        } else if (line.startsWith('f ')) {
          const indices = line
            .split(/\s+/)
            .slice(1)
            .map((token) => parseInt(token.split('/')[0], 10))
            .filter((index) => Number.isFinite(index) && index !== 0);
          for (let index = 1; index + 1 < indices.length; index += 1) {
            for (const corner of [indices[0], indices[index], indices[index + 1]]) {
              const base = (corner < 0 ? vertices.length / 3 + corner : corner - 1) * 3;
              triangles.push(vertices[base] || 0, vertices[base + 1] || 0, vertices[base + 2] || 0);
            }
          }
        }
      }
      return new Float32Array(triangles);
    };

    const quatToMatrix = (x, y, z, w) => {
      const m = new Float64Array(16);
      const xx = x * x;
      const yy = y * y;
      const zz = z * z;
      m[0] = 1 - 2 * (yy + zz);
      m[1] = 2 * (x * y + z * w);
      m[2] = 2 * (x * z - y * w);
      m[4] = 2 * (x * y - z * w);
      m[5] = 1 - 2 * (xx + zz);
      m[6] = 2 * (y * z + x * w);
      m[8] = 2 * (x * z + y * w);
      m[9] = 2 * (y * z - x * w);
      m[10] = 1 - 2 * (xx + yy);
      m[15] = 1;
      return m;
    };

    const multiplyMatrix = (left, right) => {
      const out = new Float64Array(16);
      for (let row = 0; row < 4; row += 1) {
        for (let column = 0; column < 4; column += 1) {
          let sum = 0;
          for (let index = 0; index < 4; index += 1) sum += left[index * 4 + row] * right[column * 4 + index];
          out[column * 4 + row] = sum;
        }
      }
      return out;
    };

    const nodeMatrix = (node) => {
      if (Array.isArray(node.matrix) && node.matrix.length === 16) return Float64Array.from(node.matrix);
      let matrix = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      if (node.rotation) matrix = quatToMatrix(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]);
      if (node.scale) {
        const scale = new Float64Array([node.scale[0], 0, 0, 0, 0, node.scale[1], 0, 0, 0, 0, node.scale[2], 0, 0, 0, 0, 1]);
        matrix = multiplyMatrix(matrix, scale);
      }
      if (node.translation) {
        const translate = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, node.translation[0], node.translation[1], node.translation[2], 1]);
        matrix = multiplyMatrix(translate, matrix);
      }
      return matrix;
    };

    const parseGltf = (bytes) => {
      let json = null;
      let binary = null;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes.length > 12 && view.getUint32(0, true) === 0x46546c67) {
        const length = view.getUint32(8, true);
        let offset = 12;
        while (offset < Math.min(length, bytes.length)) {
          const chunkLength = view.getUint32(offset, true);
          const chunkType = view.getUint32(offset + 4, true);
          const start = offset + 8;
          if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + chunkLength)));
          if (chunkType === 0x004e4942) binary = bytes.subarray(start, start + chunkLength);
          offset = start + chunkLength;
        }
      } else {
        json = JSON.parse(new TextDecoder().decode(bytes));
        const uri = json.buffers && json.buffers[0] && json.buffers[0].uri;
        if (uri && uri.startsWith('data:')) {
          const base64 = uri.slice(uri.indexOf(',') + 1);
          const raw = atob(base64);
          binary = new Uint8Array(raw.length);
          for (let index = 0; index < raw.length; index += 1) binary[index] = raw.charCodeAt(index);
        }
      }
      if (!json || !binary) throw new Error(t('需要 .glb（或内嵌 data URI 的 .gltf）；外部 .bin 无法读取'));
      const readAccessor = (accessorIndex) => {
        const accessor = json.accessors[accessorIndex];
        const bufferView = json.bufferViews[accessor.bufferView];
        const components = accessor.type === 'VEC3' ? 3 : accessor.type === 'VEC2' ? 2 : 1;
        const offset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
        const stride = bufferView.byteStride || components * 4;
        const count = accessor.count;
        const out = new Float32Array(count * components);
        const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
        for (let index = 0; index < count; index += 1) {
          for (let part = 0; part < components; part += 1) {
            out[index * components + part] = data.getFloat32(offset + index * stride + part * 4, true);
          }
        }
        return out;
      };
      const triangles = [];
      const visit = (nodeIndex, parent) => {
        const node = json.nodes[nodeIndex];
        if (!node) return;
        const matrix = multiplyMatrix(parent, nodeMatrix(node));
        if (typeof node.mesh === 'number') {
          const mesh = json.meshes[node.mesh];
          for (const primitive of mesh.primitives || []) {
            if (primitive.mode !== undefined && primitive.mode !== 4) continue;
            const attributes = primitive.attributes || {};
            if (attributes.POSITION === undefined) continue;
            const points = readAccessor(attributes.POSITION);
            const indices = primitive.indices !== undefined ? readAccessor(primitive.indices) : null;
            const order = indices || points.map((_, index) => index);
            const stride = 3;
            for (let index = 0; index < order.length; index += 1) {
              const source = order[index] * stride;
              const x = points[source] || 0;
              const y = points[source + 1] || 0;
              const z = points[source + 2] || 0;
              triangles.push(
                matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
                matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
                matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
              );
            }
          }
        }
        for (const child of node.children || []) visit(child, matrix);
      };
      const identity = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const scene = json.scenes && json.scenes[json.scene || 0];
      for (const nodeIndex of (scene && scene.nodes) || []) visit(nodeIndex, identity);
      return new Float32Array(triangles);
    };

    const withNormals = (positions) => {
      const count = Math.floor(positions.length / 9);
      const out = new Float32Array(count * 18);
      for (let index = 0; index < count; index += 1) {
        const at = index * 9;
        const ax = positions[at];
        const ay = positions[at + 1];
        const az = positions[at + 2];
        const bx = positions[at + 3];
        const by = positions[at + 4];
        const bz = positions[at + 5];
        const cx = positions[at + 6];
        const cy = positions[at + 7];
        const cz = positions[at + 8];
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        for (let corner = 0; corner < 3; corner += 1) {
          const from = at + corner * 3;
          const to = index * 18 + corner * 6;
          out[to] = positions[from];
          out[to + 1] = positions[from + 1];
          out[to + 2] = positions[from + 2];
          out[to + 3] = nx;
          out[to + 4] = ny;
          out[to + 5] = nz;
        }
      }
      return out;
    };

    const perspective = (fieldOfView, aspect, near, far) => {
      const f = 1 / Math.tan(fieldOfView / 2);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
    };

    const lookAt = (eye, target, up) => {
      const z = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
      const zl = Math.hypot(z[0], z[1], z[2]) || 1;
      z[0] /= zl;
      z[1] /= zl;
      z[2] /= zl;
      const x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
      const xl = Math.hypot(x[0], x[1], x[2]) || 1;
      x[0] /= xl;
      x[1] /= xl;
      x[2] /= xl;
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      return new Float32Array([
        x[0], y[0], z[0], 0,
        x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0,
        -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
        -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
        -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
        1,
      ]);
    };

    // Distance and angle between picked surface points; values are in model units.
    const describeMeasure = (mode, points) => {
      const round = (value) => (Math.abs(value) >= 100 ? value.toFixed(2) : Math.abs(value) >= 10 ? value.toFixed(3) : value.toFixed(4));
      if (mode === 'distance' && points.length === 2) {
        const [a, b] = points;
        return t('距离 {value}', { value: round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])) });
      }
      if (mode === 'angle' && points.length === 3) {
        const [a, b, c] = points;
        const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        const lu = Math.hypot(u[0], u[1], u[2]);
        const lv = Math.hypot(v[0], v[1], v[2]);
        if (!lu || !lv) return '';
        const cosine = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)));
        return t('夹角 {value}°', { value: (Math.acos(cosine) * 180 / Math.PI).toFixed(1) });
      }
      return '';
    };
