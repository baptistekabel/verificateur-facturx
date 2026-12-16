/**
 * Vérificateur Factur-X : lit une facture Factur-X (PDF/A-3 avec XML joint) ou
 * son XML CII, et contrôle les règles métier de la norme EN 16931 et les
 * mentions françaises. Aucun envoi réseau, aucune dépendance : Node 18+ et
 * navigateurs récents.
 *
 * Deux niveaux :
 *  - "anomalie"   : une règle écrite n'est pas respectée (règle BR de l'EN 16931,
 *                   mention obligatoire du CGI) ;
 *  - "a-verifier" : ce que le fichier seul ne permet pas de trancher, ou un
 *                   usage à corriger.
 */
import { extraireXmlDuPdf } from "./pdf.js";
import { lireXml, tous, un, texte } from "./xml.js";

export const PROFILS = {
  "urn:factur-x.eu:1p0:minimum": "MINIMUM",
  "urn:factur-x.eu:1p0:basicwl": "BASIC WL",
  "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic": "BASIC",
  "urn:cen.eu:en16931:2017": "EN 16931",
  "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended": "EXTENDED",
};

const TYPES = { 380: "facture", 381: "avoir", 384: "facture rectificative", 386: "facture d'acompte", 389: "autofacture", 261: "autofacture d'avoir", 393: "facture affacturée", 396: "avoir affacturé" };

const R = {
  en: (br) => `EN 16931-1, règle ${br}`,
  cgi: "art. 242 nonies A, annexe II du CGI",
  cgiRef: "art. 242 nonies A, annexe II du CGI (mentions de la réforme de la facturation électronique)",
  ccom: "art. L. 441-9 du code de commerce",
  fx: "Spécification Factur-X (FNFE-MPE / FeRD)",
  efact: "art. 289 bis du CGI (facture électronique : données structurées)",
};

const centimes = (s) => {
  const t = String(s ?? "").trim();
  if (!t || !/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
};
const euros = (c, dev = "EUR") => (c / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (dev === "EUR" ? " €" : ` ${dev}`);

function sirenValide(s) {
  if (!/^\d{9}$/.test(s)) return false;
  let t = 0;
  for (let i = 0; i < 9; i++) { let c = +s[8 - i]; if (i % 2) { c *= 2; if (c > 9) c -= 9; } t += c; }
  return t % 10 === 0;
}
/** Numéro de TVA français : FR + clé sur 2 caractères + SIREN ; clé = (12 + 3 × (SIREN mod 97)) mod 97. */
function tvaFrValide(v) {
  const m = /^FR(\d{2})(\d{9})$/.exec(v.replace(/\s/g, "").toUpperCase());
  if (!m) return /^FR[0-9A-HJ-NP-Z]{2}\d{9}$/.test(v.replace(/\s/g, "").toUpperCase());
  return Number(m[1]) === (12 + 3 * (Number(m[2]) % 97)) % 97;
}

/**
 * @param {Uint8Array|ArrayBuffer|string} contenu PDF Factur-X ou XML CII
 * @param {{ nomFichier?: string }} [options]
 */
export async function verifierFacturX(contenu, options = {}) {
  const anomalies = [];
  const signaler = (niveau, code, message, regle) => anomalies.push({ niveau, code, message, regle });
  const infos = { nomFichier: options.nomFichier ?? null, nature: null, pdfa: null, nomJoint: null, profil: null };
  let facture = null;

  let xml = null;
  if (typeof contenu === "string") { xml = contenu; infos.nature = "xml"; }
  else {
    const octets = contenu instanceof Uint8Array ? contenu : new Uint8Array(contenu);
    const debut = new TextDecoder("latin1").decode(octets.subarray(0, 8));
    if (debut.startsWith("%PDF-")) {
      infos.nature = "pdf";
      const pdf = await extraireXmlDuPdf(octets);
      Object.assign(infos, { pdfa: pdf.pdfa, nomJoint: pdf.nomJoint, afRelationship: pdf.afRelationship });
      if (!pdf.xml) {
        signaler("anomalie", "pas-de-xml", "Ce PDF ne contient pas de données Factur-X : c'est une facture PDF simple, pas une facture électronique au sens de la réforme.", R.efact);
        return fin();
      }
      xml = pdf.xml;
      if (!pdf.pdfa || !pdf.pdfa.startsWith("PDF/A-3")) signaler("a-verifier", "pdfa", `Le PDF se déclare ${pdf.pdfa ?? "sans conformité PDF/A"} : une facture Factur-X est un PDF/A-3.`, R.fx);
      if (pdf.nomJoint && pdf.nomJoint.toLowerCase() !== "factur-x.xml") signaler("a-verifier", "nom-joint", `Le XML joint s'appelle « ${pdf.nomJoint} » : Factur-X attend « factur-x.xml ».`, R.fx);
      if (!pdf.afRelationship) signaler("a-verifier", "af-relationship", "La relation du fichier joint (AFRelationship) n'est pas déclarée : Data, Source ou Alternative est attendue.", R.fx);
    } else {
      xml = new TextDecoder("utf-8").decode(octets).replace(/^﻿/, "");
      infos.nature = "xml";
    }
  }

  if (/<(?:[\w-]+:)?(?:Invoice|CreditNote)\b[^>]*urn:oasis:names:specification:ubl/.test(xml) && !/CrossIndustryInvoice/.test(xml)) {
    infos.format = "UBL";
    signaler("a-verifier", "ubl", "Facture au format UBL : ce vérificateur lit la syntaxe CII (celle de Factur-X).", R.fx);
    return fin();
  }
  const doc = lireXml(xml);
  const cii = un(doc, "CrossIndustryInvoice");
  if (!cii) {
    signaler("anomalie", "pas-cii", "Le XML n'est pas une facture CII (élément CrossIndustryInvoice absent).", R.fx);
    return fin();
  }
  infos.format = "CII";

  /* Profil (BT-24) */
  const idProfil = texte(cii, "ExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID");
  infos.profil = PROFILS[idProfil] ?? (idProfil || null);
  if (!idProfil) signaler("anomalie", "BR-01", "Le profil (BT-24, identifiant de spécification) est absent.", R.en("BR-01"));
  const complet = ["BASIC", "EN 16931", "EXTENDED"].includes(infos.profil);
  if (["MINIMUM", "BASIC WL"].includes(infos.profil)) signaler("a-verifier", "profil-partiel", `Profil ${infos.profil} : il ne porte pas les lignes de la facture. La spécification Factur-X ne le tient pas pour une facture complète ; préférez BASIC, EN 16931 ou EXTENDED.`, R.fx);

  const doc0 = un(cii, "ExchangedDocument");
  const tx = un(cii, "SupplyChainTradeTransaction");
  const accord = un(tx, "ApplicableHeaderTradeAgreement");
  const reglement = un(tx, "ApplicableHeaderTradeSettlement");
  const vendeur = un(accord, "SellerTradeParty");
  const acheteur = un(accord, "BuyerTradeParty");
  const sommes = un(reglement, "SpecifiedTradeSettlementHeaderMonetarySummation");
  const devise = texte(reglement, "InvoiceCurrencyCode");

  /* En-tête */
  const numero = texte(doc0, "ID");
  const type = texte(doc0, "TypeCode");
  const dateBrute = texte(doc0, "IssueDateTime/DateTimeString");
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(dateBrute);
  if (!numero) signaler("anomalie", "BR-02", "Le numéro de facture (BT-1) est absent.", R.en("BR-02"));
  if (!dateBrute) signaler("anomalie", "BR-03", "La date d'émission (BT-2) est absente.", R.en("BR-03"));
  else if (!date) signaler("anomalie", "date", `La date d'émission « ${dateBrute} » n'est pas au format AAAAMMJJ (format 102).`, R.en("BR-03"));
  if (!type) signaler("anomalie", "BR-04", "Le type de document (BT-3) est absent.", R.en("BR-04"));
  else if (!TYPES[type]) signaler("a-verifier", "type", `Type de document ${type} : peu courant, vérifiez qu'il est admis par votre plateforme.`, R.en("BR-04"));
  if (!devise) signaler("anomalie", "BR-05", "La devise de la facture (BT-5) est absente.", R.en("BR-05"));

  /* Parties */
  const nomVendeur = texte(vendeur, "Name");
  const nomAcheteur = texte(acheteur, "Name");
  const paysVendeur = texte(vendeur, "PostalTradeAddress/CountryID");
  const paysAcheteur = texte(acheteur, "PostalTradeAddress/CountryID");
  if (!nomVendeur) signaler("anomalie", "BR-06", "Le nom du vendeur (BT-27) est absent.", R.en("BR-06"));
  if (!nomAcheteur) signaler("anomalie", "BR-07", "Le nom de l'acheteur (BT-44) est absent.", R.en("BR-07"));
  if (complet && !un(vendeur, "PostalTradeAddress")) signaler("anomalie", "BR-08", "L'adresse du vendeur (BG-5) est absente.", R.en("BR-08"));
  if (!paysVendeur) signaler("anomalie", "BR-09", "Le pays du vendeur (BT-40) est absent.", R.en("BR-09"));
  if (complet && !un(acheteur, "PostalTradeAddress")) signaler("anomalie", "BR-10", "L'adresse de l'acheteur (BG-8) est absente.", R.en("BR-10"));
  if (complet && !paysAcheteur) signaler("anomalie", "BR-11", "Le pays de l'acheteur (BT-55) est absent.", R.en("BR-11"));

  /* Montants (BG-22) */
  const m = (nom) => centimes(texte(sommes, nom));
  const taxeTotale = (() => {
    const ns = tous(sommes ?? { enfants: [] }, "TaxTotalAmount");
    const n = ns.find((x) => !x.attrs.currencyID || x.attrs.currencyID === devise) ?? ns[0];
    return n ? centimes(n.texte) : null;
  })();
  const t = {
    lignes: m("LineTotalAmount"), remises: m("AllowanceTotalAmount") ?? 0, charges: m("ChargeTotalAmount") ?? 0,
    ht: m("TaxBasisTotalAmount"), tva: taxeTotale, ttc: m("GrandTotalAmount"), deja: m("TotalPrepaidAmount") ?? 0,
    arrondi: m("RoundingAmount") ?? 0, du: m("DuePayableAmount"),
  };
  if (complet && t.lignes === null) signaler("anomalie", "BR-12", "Le total des lignes (BT-106) est absent.", R.en("BR-12"));
  if (t.ht === null) signaler("anomalie", "BR-13", "Le total hors taxe (BT-109) est absent.", R.en("BR-13"));
  if (t.ttc === null) signaler("anomalie", "BR-14", "Le total TTC (BT-112) est absent.", R.en("BR-14"));
  if (t.du === null) signaler("anomalie", "BR-15", "Le montant à payer (BT-115) est absent.", R.en("BR-15"));

  /* Lignes */
  const lignes = tous(tx ?? { enfants: [] }, "IncludedSupplyChainTradeLineItem");
  if (complet && !lignes.length) signaler("anomalie", "BR-16", "La facture n'a aucune ligne (BG-25).", R.en("BR-16"));
  if (lignes.length && t.lignes !== null) {
    const totaux = lignes.map((l) => centimes(texte(l, "SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount")));
    if (totaux.every((x) => x !== null)) {
      const somme = totaux.reduce((a, b) => a + b, 0);
      if (somme !== t.lignes) signaler("anomalie", "BR-CO-10", `Les lignes font ${euros(somme, devise)}, le total des lignes (BT-106) porte ${euros(t.lignes, devise)}.`, R.en("BR-CO-10"));
    }
  }
  if (t.lignes !== null && t.ht !== null && t.lignes - t.remises + t.charges !== t.ht) signaler("anomalie", "BR-CO-13", `Total des lignes ${euros(t.lignes, devise)} − remises ${euros(t.remises, devise)} + frais ${euros(t.charges, devise)} = ${euros(t.lignes - t.remises + t.charges, devise)}, le hors taxe (BT-109) porte ${euros(t.ht, devise)}.`, R.en("BR-CO-13"));

  /* TVA par taux (BG-23) */
  const taxes = tous(reglement ?? { enfants: [] }, "ApplicableTradeTax");
  let sommeTva = 0, tvaLisible = taxes.length > 0;
  for (const x of taxes) {
    const base = centimes(texte(x, "BasisAmount")), montant = centimes(texte(x, "CalculatedAmount"));
    const taux = Number(texte(x, "RateApplicablePercent") || "0");
    const cat = texte(x, "CategoryCode");
    if (montant === null) { tvaLisible = false; continue; }
    sommeTva += montant;
    if (base !== null && Number.isFinite(taux)) {
      const attendu = Math.round((base * taux) / 100);
      if (Math.abs(attendu - montant) > 1) signaler("anomalie", "BR-CO-17", `TVA à ${taux} % (catégorie ${cat || "?"}) : ${euros(base, devise)} × ${taux} % = ${euros(attendu, devise)}, la facture porte ${euros(montant, devise)}.`, R.en("BR-CO-17"));
    }
    if (["E", "AE", "K", "G", "O"].includes(cat) && !texte(x, "ExemptionReason") && !texte(x, "ExemptionReasonCode")) signaler("anomalie", "exoneration", `TVA de catégorie ${cat} sans motif d'exonération (BT-120 ou BT-121).`, R.en(`BR-${cat === "K" ? "IC" : cat}-10`));
  }
  if (tvaLisible && t.tva !== null && sommeTva !== t.tva) signaler("anomalie", "BR-CO-14", `Les montants de TVA par taux font ${euros(sommeTva, devise)}, le total de TVA (BT-110) porte ${euros(t.tva, devise)}.`, R.en("BR-CO-14"));
  if (t.ht !== null && t.ttc !== null && t.ht + (t.tva ?? 0) !== t.ttc) signaler("anomalie", "BR-CO-15", `Hors taxe ${euros(t.ht, devise)} + TVA ${euros(t.tva ?? 0, devise)} = ${euros(t.ht + (t.tva ?? 0), devise)}, le TTC (BT-112) porte ${euros(t.ttc, devise)}.`, R.en("BR-CO-15"));
  if (t.ttc !== null && t.du !== null && t.ttc - t.deja + t.arrondi !== t.du) signaler("anomalie", "BR-CO-16", `TTC ${euros(t.ttc, devise)} − déjà payé ${euros(t.deja, devise)} + arrondi ${euros(t.arrondi, devise)} = ${euros(t.ttc - t.deja + t.arrondi, devise)}, le montant à payer (BT-115) porte ${euros(t.du, devise)}.`, R.en("BR-CO-16"));

  /* Échéance */
  const termes = un(reglement, "SpecifiedTradePaymentTerms");
  if (t.du > 0 && !texte(termes, "DueDateDateTime/DateTimeString") && !texte(termes, "Description")) signaler("anomalie", "BR-CO-25", "Montant à payer positif sans date d'échéance (BT-9) ni conditions de paiement (BT-20).", R.en("BR-CO-25"));

  /* Mentions françaises */
  const sirenV = tous(vendeur ?? { enfants: [] }, "SpecifiedLegalOrganization/ID").map((n) => n.texte.trim())[0] ?? "";
  const tvaV = tous(vendeur ?? { enfants: [] }, "SpecifiedTaxRegistration/ID").find((n) => (n.attrs.schemeID || "VA") === "VA")?.texte.trim() ?? "";
  const sirenA = tous(acheteur ?? { enfants: [] }, "SpecifiedLegalOrganization/ID").map((n) => n.texte.trim())[0] ?? "";
  if (paysVendeur === "FR" || (!paysVendeur && /^FR/.test(tvaV))) {
    if (!sirenV) signaler("anomalie", "siren-vendeur", "Le SIREN du vendeur (BT-30) est absent.", R.cgi);
    else if (!sirenValide(sirenV.slice(0, 9))) signaler("anomalie", "siren-vendeur", `Le SIREN du vendeur « ${sirenV} » est invalide (clé de contrôle).`, R.cgi);
    if ((t.tva ?? 0) !== 0 && !tvaV) signaler("anomalie", "tva-vendeur", "La facture porte de la TVA sans numéro de TVA intracommunautaire du vendeur (BT-31).", R.cgi);
    else if (tvaV && /^FR/i.test(tvaV) && !tvaFrValide(tvaV)) signaler("anomalie", "tva-vendeur", `Le numéro de TVA « ${tvaV} » a une clé invalide.`, R.cgi);
    else if (tvaV && sirenV && /^FR\d{11}$/i.test(tvaV.replace(/\s/g, "")) && tvaV.replace(/\s/g, "").slice(-9) !== sirenV.slice(0, 9)) signaler("a-verifier", "tva-siren", "Le numéro de TVA ne contient pas le SIREN du vendeur.", R.cgi);
  }
  if (paysAcheteur === "FR" && complet) {
    if (!sirenA) signaler("a-verifier", "siren-acheteur", "Le SIREN de l'acheteur (BT-47) est absent : il devient obligatoire avec la réforme de la facturation électronique entre entreprises établies en France.", R.cgiRef);
    else if (!sirenValide(sirenA.slice(0, 9))) signaler("anomalie", "siren-acheteur", `Le SIREN de l'acheteur « ${sirenA} » est invalide (clé de contrôle).`, R.cgiRef);
  }
  if (complet && paysVendeur === "FR") {
    const notes = tous(doc0 ?? { enfants: [] }, "IncludedNote").map((n) => texte(n, "SubjectCode"));
    if (!notes.includes("PMD")) signaler("a-verifier", "penalites", "Aucune note de pénalités de retard (code PMD) : obligatoire entre professionnels.", R.ccom);
    if (!notes.includes("PMT")) signaler("a-verifier", "indemnite", "Aucune note sur l'indemnité forfaitaire de 40 € pour frais de recouvrement (code PMT) : obligatoire entre professionnels.", R.ccom);
    if (!notes.includes("AAB")) signaler("a-verifier", "escompte", "Aucune note sur l'escompte pour paiement anticipé (code AAB), même pour dire qu'il n'y en a pas.", R.ccom);
  }

  facture = {
    numero, type: type ? `${type}${TYPES[type] ? ` (${TYPES[type]})` : ""}` : null,
    date: date ? `${date[1]}-${date[2]}-${date[3]}` : null, devise: devise || null,
    vendeur: { nom: nomVendeur || null, siren: sirenV || null, tva: tvaV || null, pays: paysVendeur || null },
    acheteur: { nom: nomAcheteur || null, siren: sirenA || null, pays: paysAcheteur || null },
    totaux: t, nbLignes: lignes.length,
  };
  return fin();

  function fin() {
    const nbAnomalies = anomalies.filter((a) => a.niveau === "anomalie").length;
    return { conforme: nbAnomalies === 0 && infos.format === "CII", nbAnomalies, nbAVerifier: anomalies.length - nbAnomalies, anomalies, facture, infos, xml };
  }
}
