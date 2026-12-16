#!/usr/bin/env node
/**
 * verificateur-facturx <facture.pdf|facture.xml> [autres] [--json] [--xml]
 *   --json : résultat complet en JSON
 *   --xml  : écrit le XML extrait du PDF (factur-x.xml) sur la sortie standard
 * Code de sortie : 0 conforme, 1 anomalie, 2 fichier illisible.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { verifierFacturX } from "./verifier.js";

const args = process.argv.slice(2);
const json = args.includes("--json"), seulXml = args.includes("--xml");
const fichiers = args.filter((a) => !a.startsWith("--"));

if (!fichiers.length || args.includes("--help") || args.includes("-h")) {
  console.log(`Vérificateur Factur-X : contrôle une facture électronique Factur-X (PDF/A-3 ou XML CII)
selon la norme EN 16931 et les mentions françaises.

Usage : verificateur-facturx <facture.pdf|facture.xml> [autres] [--json] [--xml]

  --json   résultat complet au format JSON
  --xml    extrait le XML de la facture (factur-x.xml) sur la sortie standard

Le fichier est lu sur votre machine : rien n'est envoyé.
Version en ligne, sans installation : https://lebak.fr/verifier-facture-electronique/`);
  process.exit(fichiers.length ? 0 : 2);
}

let code = 0;
const sorties = [];
for (const f of fichiers) {
  let contenu;
  try { contenu = readFileSync(f); } catch (e) { console.error(`Impossible de lire ${f} : ${e.message}`); code = 2; continue; }
  const r = await verifierFacturX(new Uint8Array(contenu), { nomFichier: basename(f) });
  if (!r.conforme && code === 0) code = 1;
  if (seulXml) {
    if (r.xml) process.stdout.write(r.xml); else { console.error(`${f} : aucun XML Factur-X trouvé.`); code = 1; }
    continue;
  }
  if (json) { const { xml, ...reste } = r; sorties.push({ fichier: f, ...reste }); continue; }

  const fa = r.facture, i = r.infos;
  console.log(`\n${basename(f)}`);
  console.log(`  ${i.nature === "pdf" ? `PDF${i.pdfa ? ` (${i.pdfa})` : ""}${i.nomJoint ? `, XML joint « ${i.nomJoint} »` : ""}` : "XML"} · ${i.format ?? "format inconnu"}${i.profil ? ` · profil ${i.profil}` : ""}`);
  if (fa) {
    const eur = (c) => (c === null ? "?" : (c / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 }) + (fa.devise && fa.devise !== "EUR" ? ` ${fa.devise}` : " €"));
    console.log(`  ${fa.type ?? "Document"} n° ${fa.numero || "?"} du ${fa.date ? fa.date.split("-").reverse().join("/") : "?"} · ${fa.nbLignes} ligne(s)`);
    console.log(`  ${fa.vendeur.nom ?? "?"}${fa.vendeur.siren ? ` (SIREN ${fa.vendeur.siren})` : ""} → ${fa.acheteur.nom ?? "?"}${fa.acheteur.siren ? ` (SIREN ${fa.acheteur.siren})` : ""}`);
    console.log(`  HT ${eur(fa.totaux.ht)} · TVA ${eur(fa.totaux.tva)} · TTC ${eur(fa.totaux.ttc)} · à payer ${eur(fa.totaux.du)}`);
  }
  console.log(r.conforme
    ? `  ✔ Aucune anomalie${r.nbAVerifier ? `, ${r.nbAVerifier} point(s) à vérifier` : ""}.`
    : `  ✘ ${r.nbAnomalies} anomalie(s), ${r.nbAVerifier} point(s) à vérifier.`);
  for (const a of r.anomalies) console.log(`  ${a.niveau === "anomalie" ? "✘" : "•"} ${a.message}\n      ${a.regle}`);
}
if (json) console.log(JSON.stringify(sorties.length === 1 ? sorties[0] : sorties, null, 2));
else if (!seulXml) console.log("\nContrôle des données de la facture : il ne remplace pas la validation de votre plateforme agréée.\nFait par Lebak, la compta qui a du métier : https://lebak.fr");
process.exit(code);
