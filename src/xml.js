/**
 * Lecteur XML minimal, sans dépendance : assez pour une facture CII (éléments,
 * attributs, texte, CDATA, entités). Les préfixes d'espaces de noms sont
 * ignorés : on cherche par nom local, comme le font les règles EN 16931.
 */

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoderEntites = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (t, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITES[e] ?? t);

/** @typedef {{ nom: string, attrs: Record<string,string>, enfants: Noeud[], texte: string }} Noeud */

/** @returns {Noeud} la racine */
export function lireXml(source) {
  const racine = { nom: "#document", attrs: {}, enfants: [], texte: "" };
  const pile = [racine];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([\w.:-]+)\s*>|<([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(source))) {
    const haut = pile[pile.length - 1];
    if (m[1] !== undefined) haut.texte += m[1];
    else if (m[2]) {
      if (pile.length > 1) pile.pop();
    } else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].replace(/^.*:/, "")] = decoderEntites(a[2] ?? a[3]);
      const n = { nom: m[3].replace(/^.*:/, ""), attrs, enfants: [], texte: "" };
      haut.enfants.push(n);
      if (!m[5]) pile.push(n);
    } else if (m[6] !== undefined) haut.texte += decoderEntites(m[6]);
  }
  return racine;
}

/** Tous les nœuds au bout d'un chemin de noms locaux (« A/B/C »). */
export function tous(noeud, chemin) {
  let courants = [noeud];
  for (const nom of chemin.split("/")) courants = courants.flatMap((n) => n.enfants.filter((e) => e.nom === nom));
  return courants;
}

/** Le premier nœud au bout du chemin, ou null. */
export const un = (noeud, chemin) => (noeud ? tous(noeud, chemin)[0] ?? null : null);

/** Le texte (nettoyé) au bout du chemin, ou "". */
export const texte = (noeud, chemin) => (un(noeud, chemin)?.texte ?? "").trim();
