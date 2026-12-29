
    // ---------------- file reads (shared by the viewers) ----------------
    // Generated client remotes answer with a RemoteResult envelope `{ ok, value }`.
    const unwrap = (result) => {
      if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'ok')) {
        if (!result.ok) {
          const error = result.error || {};
          throw new Error(error.message || error.code || 'remote request failed');
        }
        return result.value;
      }
      return result;
    };

    const workspaceFiles = () => {
      const files = ctxRef && ctxRef.get('remote:workspaceFiles');
      return files && typeof files.read === 'function' ? files : null;
    };

    // DSH 0.4 takes an absolute WorkspaceLocation on every workspaceFiles RPC. The Host knows
    // the Session's root, so ask it and build the location here; the old relative shape would
    // be rejected with gateway/bad-request.
    const workspaceRoots = new Map();
    const workspaceRoot = async (sessionId, signal) => {
      if (!sessionId) throw new Error('session is required to locate the workspace');
      const cached = workspaceRoots.get(sessionId);
      if (cached && Date.now() - cached.at < 4000) return cached.root;
      const query = new URLSearchParams({ sessionId }).toString();
      const response = await fetch('/dsh-canvas/root?' + query, { signal });
      if (!response.ok) throw new Error('workspace root unavailable (HTTP ' + response.status + ')');
      const body = await response.json();
      if (!body || !body.root) throw new Error('workspace root unavailable');
      let root = String(body.root).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
      if (root.length > 3) root = root.replace(/\/+$/, '');
      workspaceRoots.set(sessionId, { root, at: Date.now() });
      return root;
    };
    const workspaceLocation = (root, path) => {
      const value = normalizePath(path);
      if (!value || value === '.') return { path: root };
      if (isAbsolutePath(value)) return { path: value };
      return { path: String(root).replace(/\/+$/, '') + '/' + value };
    };
    const bytesOf = (value) => {
      let data = value;
      if (data && typeof data === 'object' && !(data instanceof Uint8Array) && 'data' in data) data = data.data;
      if (data instanceof Uint8Array) return data;
      if (data instanceof ArrayBuffer) return new Uint8Array(data);
      if (Array.isArray(data)) return Uint8Array.from(data);
      if (typeof data === 'string') {
        try {
          const binary = atob(data);
          const out = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
          return out;
        } catch {
          return null;
        }
      }
      return data;
    };

    const readTextPages = async (sessionId, path, signal, maxPages) => {
      const files = workspaceFiles();
      if (!files) throw new Error('workspaceFiles.read unavailable');
      await assertFits(sessionId, path, fileKind(path), signal);
      const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
      let text = '';
      let offset = 1;
      let absolutePath = '';
      let version;
      let truncated = false;
      const budget = Math.max(1, Number(maxPages) || 12);
      for (let page = 0; page < budget; page += 1) {
        const result = unwrap(await files.read(sessionId, location, { offset }, signal));
        if (page === 0 && result) {
          absolutePath = String(result.absolutePath || location.path || '');
          version = result.version;
        }
        text += (text ? '\n' : '') + String(result && result.text ? result.text : '');
        if (!result || result.eof) break;
        if (page === budget - 1) truncated = true;
        offset += Math.max(1, Number(result.lines) || 1000);
      }
      // The remote may not report a version; our own metadata route always does, and
      // assertFits has just refreshed it.
      return { text, absolutePath, version: fileVersionOf(path) || version, truncated };
    };

    const readBytesFile = async (sessionId, path, signal) => {
      const files = workspaceFiles();
      if (!files || typeof files.readBytes !== 'function') throw new Error('workspaceFiles.readBytes unavailable');
      // Refuse oversized payloads before they are materialised in memory.
      await assertFits(sessionId, path, fileKind(path), signal);
      const location = workspaceLocation(await workspaceRoot(sessionId, signal), path);
      const result = unwrap(await files.readBytes(sessionId, location, {}, signal));
      return bytesOf(result);
    };

    const mimeOf = (path) => {
      const ext = (/\.([a-z0-9]+)$/i.exec(String(path || '')) || [, ''])[1].toLowerCase();
      if (ext === 'svg') return 'image/svg+xml';
      if (ext === 'png') return 'image/png';
      if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
      if (ext === 'gif') return 'image/gif';
      if (ext === 'webp') return 'image/webp';
      if (ext === 'bmp') return 'image/bmp';
      if (ext === 'ico') return 'image/x-icon';
      return 'application/octet-stream';
    };

    // A small file can still decode into gigabytes of pixels. Reading the dimensions out
    // of the header is cheap, and lets us refuse before the browser allocates the raster.
    const MAX_IMAGE_PIXELS = 40 * 1000 * 1000;
    const imagePixelSize = (bytes) => {
      if (!bytes || bytes.length < 24) return null;
      const view = new DataView(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, Math.min(bytes.byteLength || bytes.length, 32));
      const byteAt = (index) => (bytes[index] === undefined ? 0 : bytes[index]);
      // PNG: IHDR carries width/height as big-endian 32-bit integers.
      if (byteAt(0) === 0x89 && byteAt(1) === 0x50 && byteAt(2) === 0x4e && byteAt(3) === 0x47) {
        return { width: view.getUint32(16), height: view.getUint32(20) };
      }
      // GIF: little-endian 16-bit dimensions right after the signature.
      if (byteAt(0) === 0x47 && byteAt(1) === 0x49 && byteAt(2) === 0x46) {
        return { width: byteAt(6) | (byteAt(7) << 8), height: byteAt(8) | (byteAt(9) << 8) };
      }
      // BMP: little-endian 32-bit dimensions in the info header.
      if (byteAt(0) === 0x42 && byteAt(1) === 0x4d) {
        return {
          width: byteAt(18) | (byteAt(19) << 8) | (byteAt(20) << 16) | (byteAt(21) << 24),
          height: Math.abs(byteAt(22) | (byteAt(23) << 8) | (byteAt(24) << 16) | (byteAt(25) << 24)),
        };
      }
      // WebP: VP8X stores canvas size minus one; VP8/VP8L keep it in the frame header.
      if (byteAt(0) === 0x52 && byteAt(1) === 0x49 && byteAt(2) === 0x46 && byteAt(8) === 0x57) {
        if (byteAt(12) === 0x56 && byteAt(13) === 0x50 && byteAt(14) === 0x38 && byteAt(15) === 0x58) {
          return {
            width: 1 + (byteAt(24) | (byteAt(25) << 8) | (byteAt(26) << 16)),
            height: 1 + (byteAt(27) | (byteAt(28) << 8) | (byteAt(29) << 16)),
          };
        }
        if (byteAt(12) === 0x56 && byteAt(13) === 0x50 && byteAt(14) === 0x38 && byteAt(15) === 0x4c) {
          const bits = byteAt(21) | (byteAt(22) << 8) | (byteAt(23) << 16) | (byteAt(24) << 24);
          return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
        }
      }
      // JPEG: walk the marker segments until a start-of-frame carries the dimensions.
      if (byteAt(0) === 0xff && byteAt(1) === 0xd8) {
        const length = Math.min(bytes.byteLength || bytes.length, 64 * 1024);
        let index = 2;
        while (index + 9 < length) {
          if (bytes[index] !== 0xff) {
            index += 1;
            continue;
          }
          const marker = bytes[index + 1];
          if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            index += 2;
            continue;
          }
          const segment = (bytes[index + 2] << 8) | bytes[index + 3];
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return {
              height: (bytes[index + 5] << 8) | bytes[index + 6],
              width: (bytes[index + 7] << 8) | bytes[index + 8],
            };
          }
          if (segment < 2) return null;
          index += 2 + segment;
        }
      }
      return null;
    };
    // SVG scales without a raster budget; everything else is checked before decode.
    const imageTooLarge = (bytes, path) => {
      if (/\.svg$/i.test(String(path || ''))) return 0;
      const size = imagePixelSize(bytes);
      if (!size || !size.width || !size.height) return 0;
      const pixels = size.width * size.height;
      return pixels > MAX_IMAGE_PIXELS ? pixels : 0;
    };
