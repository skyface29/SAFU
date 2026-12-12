package ru.student.safuhub.feature.iceberg

internal object IcebergScript {
    const val READY = """
        return typeof stoPick === 'function' && typeof stoRun === 'function' &&
            typeof setKind === 'function' && typeof PAY_URL === 'string' &&
            typeof payLocked === 'function';
    """
    const val BEGIN = "window.__arktikaIcebergChunks = []; return true;"
    const val APPEND = """
        const chunks = window.__arktikaIcebergChunks;
        if (!Array.isArray(chunks) || chunks.length >= 64) throw Error('limit');
        chunks.push(Uint8Array.from(atob(args.chunk), c => c.charCodeAt(0)));
        return true;
    """
    const val PICK = """
        const chunks = window.__arktikaIcebergChunks;
        delete window.__arktikaIcebergChunks;
        if (!Array.isArray(chunks) || chunks.length === 0) throw Error('empty');
        const file = new File(chunks, args.name, {type:args.mime});
        if (!await stoPick(file)) return {error:document.getElementById('stoErr').textContent};
        try { await STO.titleP; } catch (_) {}
        return {selected:STO.kind, ready:STO.kindReady, options:Object.entries(WorkKinds.KINDS)
            .map(([id,k])=>({id,title:k.name}))};
    """
    const val FORMAT = """
        const ring = document.getElementById('stoRing');
        if (ring) { ring.checked = false; ring.disabled = true; }
        if (!STO.file || !STO.kindReady || !Object.prototype.hasOwnProperty.call(WorkKinds.KINDS,args.kind)) return {ok:false};
        setKind(args.kind);
        await stoRun();
        if (!STO.last || !document.getElementById('stoDl')) return {ok:false,error:document.getElementById('stoErr').textContent};
        let text = '';
        try {
            const [part] = await Formatter.unzip(await STO.last.blob.arrayBuffer(), 'word/document.xml');
            if (part && part.data.byteLength <= 16 * 1024 * 1024) {
                const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
                const xml = new DOMParser().parseFromString(new TextDecoder().decode(part.data), 'application/xml');
                for (const p of xml.getElementsByTagNameNS(w,'p')) {
                    if (text.length >= 8000) break;
                    for (const t of p.getElementsByTagNameNS(w,'t')) {
                        text += t.textContent.slice(0,8000-text.length);
                        if (text.length >= 8000) break;
                    }
                    text += '\n';
                }
            }
        } catch (_) {}
        return {ok:true,text:text.trim()};
    """
    private const val EXPORT_GATE = """
        const file = STO.source || STO.file;
        // If payment is configured, this constrained engine does not claim an
        // entitlement from a missing network response. Only site UI can authorize it.
        const locked = typeof PAY_URL !== 'string' || PAY_URL !== '' || !file || payLocked('format', file);
    """
    const val META = EXPORT_GATE + """
        if (locked) return {locked:true};
        if (!STO.last || !STO.last.blob) throw Error('no result');
        return {size:STO.last.blob.size,name:document.getElementById('stoDl')?.download || 'Работа.docx'};
    """
    const val EXPORT = EXPORT_GATE + """
        const blob = STO.last?.blob;
        const {start,length} = args;
        if (locked || !blob || !Number.isSafeInteger(start) || !Number.isSafeInteger(length) ||
            start < 0 || length < 1 || length > 393216 || start + length > blob.size) throw Error('range');
        const bytes = new Uint8Array(await blob.slice(start,start+length).arrayBuffer());
        let binary = '';
        for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
        return btoa(binary);
    """
}
