
    // ---------------- video container probe ----------------
    // HTML5 video does not expose a frame rate, but an MP4/MOV carries one: the
    // video track's mdhd gives timescale + duration and stts gives the sample count,
    // so fps = samples / (duration / timescale). WebM has no cheap equivalent here,
    // so the caller falls back to sampling requestVideoFrameCallback.
    const MP4_COMMON_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

    const snapFrameRate = (value) => {
      if (!Number.isFinite(value) || value < 5 || value > 240) return null;
      // Nearest wins: 30.0 must not be pulled to 29.97 just because that comes first.
      let best = null;
      let bestGap = Infinity;
      for (const rate of MP4_COMMON_RATES) {
        const gap = Math.abs(value - rate);
        if (gap < bestGap && gap <= rate * 0.005) {
          best = rate;
          bestGap = gap;
        }
      }
      if (best !== null) return best;
      return Math.round(value * 1000) / 1000;
    };

    const readBoxes = (view, start, end) => {
      const boxes = [];
      let offset = start;
      while (offset + 8 <= end) {
        let size = view.getUint32(offset);
        const type = String.fromCharCode(
          view.getUint8(offset + 4),
          view.getUint8(offset + 5),
          view.getUint8(offset + 6),
          view.getUint8(offset + 7),
        );
        let header = 8;
        if (size === 1) {
          if (offset + 16 > end) break;
          // 64-bit size: read hi/lo and stay inside the byte range.
          const hi = view.getUint32(offset + 8);
          const lo = view.getUint32(offset + 12);
          size = hi * 4294967296 + lo;
          header = 16;
        } else if (size === 0) {
          size = end - offset;
        }
        if (size < header || offset + size > end) break;
        boxes.push({ type, start: offset + header, end: offset + size });
        offset += size;
      }
      return boxes;
    };

    const findBox = (view, boxes, type) => boxes.find((box) => box.type === type) || null;
    const probeMp4FrameRate = (bytes) => {
      try {
        if (!bytes || bytes.byteLength < 16) return null;
        const view = new DataView(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, bytes.byteLength);
        const top = readBoxes(view, 0, view.byteLength);
        const moov = findBox(view, top, 'moov');
        if (!moov) return null;
        const moovBoxes = readBoxes(view, moov.start, moov.end);
        for (const trak of moovBoxes.filter((box) => box.type === 'trak')) {
          const trakBoxes = readBoxes(view, trak.start, trak.end);
          const mdia = findBox(view, trakBoxes, 'mdia');
          if (!mdia) continue;
          const mdiaBoxes = readBoxes(view, mdia.start, mdia.end);
          const hdlr = findBox(view, mdiaBoxes, 'hdlr');
          const mdhd = findBox(view, mdiaBoxes, 'mdhd');
          if (!hdlr || !mdhd) continue;
          // hdlr: version/flags(4) pre_defined(4) handler_type(4)
          const handler = String.fromCharCode(
            view.getUint8(hdlr.start + 8),
            view.getUint8(hdlr.start + 9),
            view.getUint8(hdlr.start + 10),
            view.getUint8(hdlr.start + 11),
          );
          if (handler !== 'vide') continue;
          const version = view.getUint8(mdhd.start);
          let timescale;
          let duration;
          if (version === 1) {
            timescale = view.getUint32(mdhd.start + 20);
            const hi = view.getUint32(mdhd.start + 24);
            const lo = view.getUint32(mdhd.start + 28);
            duration = hi * 4294967296 + lo;
          } else {
            timescale = view.getUint32(mdhd.start + 12);
            duration = view.getUint32(mdhd.start + 16);
          }
          if (!timescale || !duration) continue;
          const minf = findBox(view, mdiaBoxes, 'minf');
          if (!minf) continue;
          const stbl = findBox(view, readBoxes(view, minf.start, minf.end), 'stbl');
          if (!stbl) continue;
          const stts = findBox(view, readBoxes(view, stbl.start, stbl.end), 'stts');
          if (!stts) continue;
          const entries = view.getUint32(stts.start + 4);
          let samples = 0;
          for (let index = 0; index < entries; index += 1) {
            const at = stts.start + 8 + index * 8;
            if (at + 8 > view.byteLength) break;
            samples += view.getUint32(at);
          }
          if (!samples) continue;
          const fps = snapFrameRate(samples / (duration / timescale));
          if (fps) return fps;
        }
      } catch (error) {
        return null;
      }
      return null;
    };
