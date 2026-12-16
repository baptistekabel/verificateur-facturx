/**
 * Extraction du XML d'une facture Factur-X (PDF/A-3 avec un fichier XML joint).
 *
 * Sans bibliothèque PDF : on parcourt les flux du fichier, on décompresse ceux
 * qui sont en FlateDecode, et on garde celui qui contient une facture CII.
 * Un flux ne peut pas être rangé dans un flux d'objets (ISO 32000-1, 7.5.7),
 * donc le fichier joint se trouve toujours à plat dans le PDF.
 */

const latin1 = (octets) => {
  let s = "";
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
  return s;
};

/** Décompresse un flux zlib (FlateDecode). Node 18+ et navigateurs récents. */
async function inflate(octets) {
  const ds = new DecompressionStream("deflate");
  const flux = new Blob([octets]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(flux).arrayBuffer());
}

const estFactureXml = (t) => /<(?:[\w-]+:)?CrossIndustryInvoice\b/.test(t) || /<(?:[\w-]+:)?(?:Invoice|CreditNote)\b[^>]*urn:oasis:names:specification:ubl/.test(t);

/**
 * @param {Uint8Array} octets
 * @returns {Promise<{ estPdf: boolean, xml: string|null, nomJoint: string|null, pdfa: string|null, afRelationship: string|null, nbFlux: number }>}
 */
export async function extraireXmlDuPdf(octets) {
  const texte = latin1(octets);
  const res = { estPdf: texte.startsWith("%PDF-"), xml: null, nomJoint: null, pdfa: null, afRelationship: null, nbFlux: 0 };
  if (!res.estPdf) return res;

  const decodeur = new TextDecoder("utf-8");
  const re = /<<((?:[^<>]|<<(?:[^<>]|<<[^<>]*>>)*>>|<[^<>]*>)*)>>\s*stream\r?\n/g;
  const contenus = [];
  let m;
  while ((m = re.exec(texte))) {
    res.nbFlux++;
    const dict = m[1];
    const debut = m.index + m[0].length;
    const lg = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let fin = lg ? debut + Number(lg[1]) : -1;
    const finValide = fin >= 0 && /^\s*endstream/.test(texte.slice(fin, fin + 20));
    if (!finValide) {
      fin = texte.indexOf("endstream", debut);
      if (fin < 0) continue;
      while (fin > debut && (texte[fin - 1] === "\n" || texte[fin - 1] === "\r")) fin--;
    }
    let brut = octets.subarray(debut, fin);
    const filtres = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict)?.[1] ?? "";
    if (/\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)/.test(filtres)) continue;
    if (/FlateDecode/.test(filtres)) {
      try { brut = await inflate(brut); } catch { continue; }
    } else if (filtres && !/^\s*$/.test(filtres)) continue;
    const t = decodeur.decode(brut);
    contenus.push({ dict, t });
    /* mise Ã  jour incrÃ©mentale : un XML ajoutÃ© plus loin dans le fichier remplace le prÃ©cÃ©dent */
    if (estFactureXml(t)) res.xml = t.replace(/^\uFEFF/, "");
    const part = /pdfaid:part(?:>|=["'])(\d)/.exec(t);
    const conf = /pdfaid:conformance(?:>|=["'])([ABU])/i.exec(t);
    if (part && !res.pdfa) res.pdfa = `PDF/A-${part[1]}${conf ? conf[1].toLowerCase() : ""}`;
  }

  /* Nom du fichier joint et relation : dans un dictionnaire /Filespec, à plat ou dans un flux d'objets décompressé */
  const ou = [texte, ...contenus.map((c) => c.t)];
  for (const s of ou) {
    const f = /\/Type\s*\/Filespec[\s\S]{0,400}?\/(?:UF|F)\s*\(([^)]*)\)/.exec(s) || /\/(?:UF|F)\s*\(([^)]*\.xml)\)/i.exec(s);
    if (f && !res.nomJoint) res.nomJoint = f[1].replace(/^\xFE\xFF/, "").replace(/\0/g, "");
    const af = /\/AFRelationship\s*\/(\w+)/.exec(s);
    if (af && !res.afRelationship) res.afRelationship = af[1];
  }
  return res;
}
