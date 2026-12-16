# Vérificateur Factur-X : lisez et contrôlez une facture électronique

<p align="center"><img src="docs/banniere.png" alt="Vérificateur Factur-X gratuit et open source : extraction du XML et contrôle EN 16931 d'une facture électronique" width="100%"></p>

Vérificateur Factur-X gratuit et open source. Il **extrait le XML** caché dans une facture Factur-X (PDF/A-3), puis contrôle ses données : règles métier de la norme européenne **EN 16931** (totaux, TVA, mentions obligatoires) et **mentions françaises** (SIREN, numéro de TVA, pénalités de retard). Chaque anomalie cite la règle qu'elle enfreint.

- **Rien n'est envoyé** : la facture est lue sur votre machine, ou dans votre navigateur.
- **Aucune dépendance**, même code pour Node.js et le navigateur. Pas de bibliothèque PDF.
- Lit un **PDF Factur-X** ou directement le **XML CII** (`factur-x.xml`).

> Fait par [Lebak, la compta qui a du métier](https://lebak.fr). **Sans rien installer** : [vérifiez votre facture électronique en ligne](https://lebak.fr/verifier-facture-electronique/), dans votre navigateur.

## Vérifier une facture en une commande

```sh
npx verificateur-facturx facture.pdf
```

```
facture-avec-erreurs.xml
  XML · CII · profil EN 16931
  380 (facture) n° F2026-0042 du 15/12/2026 · 2 ligne(s)
  HT 1 700,00 € · TVA 340,00 € · TTC 2 040,00 € · à payer 2 400,00 €
  ✘ 6 anomalie(s), 2 point(s) à vérifier.
  ✘ Les lignes font 1 700,00 €, le total des lignes (BT-106) porte 1 750,00 €.
      EN 16931-1, règle BR-CO-10
  ✘ TVA à 20 % (catégorie S) : 1 700,00 € × 20 % = 340,00 €, la facture porte 334,00 €.
      EN 16931-1, règle BR-CO-17
  ✘ Le numéro de TVA « FR12100000009 » a une clé invalide.
      art. 242 nonies A, annexe II du CGI
  ...
```

**Extraire le XML d'une Factur-X** :

```sh
npx verificateur-facturx facture.pdf --xml > factur-x.xml
```

Options : `--json` pour un résultat complet en JSON, `--xml` pour extraire le XML. Code de sortie `0` si la facture est conforme, `1` s'il reste une anomalie, `2` si le fichier ne peut pas être lu : utilisable en intégration continue, pour tester les factures que produit votre logiciel.

Trois factures fictives sont fournies pour essayer : [`exemples/facture-facturx.pdf`](exemples/facture-facturx.pdf), [`exemples/facture-en16931.xml`](exemples/facture-en16931.xml) (conformes) et [`exemples/facture-avec-erreurs.xml`](exemples/facture-avec-erreurs.xml).

## Dans votre code (Node.js ou navigateur)

```js
import { verifierFacturX } from "verificateur-facturx";

const r = await verifierFacturX(octets, { nomFichier: "facture.pdf" });
// octets : Uint8Array ou ArrayBuffer d'un PDF Factur-X, ou chaîne XML CII

r.conforme;   // true s'il n'y a aucune anomalie
r.facture;    // numéro, date, vendeur, acheteur, totaux, nombre de lignes
r.anomalies;  // [{ niveau: "anomalie" | "a-verifier", code, message, regle }]
r.infos;      // PDF/A déclaré, nom du XML joint, format, profil
r.xml;        // le XML extrait
```

Pour seulement extraire le XML d'un PDF : `import { extraireXmlDuPdf } from "verificateur-facturx/pdf"`.

## Ce que le vérificateur contrôle

| Contrôle | Règle |
|---|---|
| Le PDF contient bien des données Factur-X (sinon : simple PDF) | art. 289 bis du CGI |
| PDF/A-3 déclaré, XML joint nommé `factur-x.xml`, relation AFRelationship | Spécification Factur-X |
| Profil déclaré (MINIMUM, BASIC WL, BASIC, EN 16931, EXTENDED) | EN 16931-1, BR-01 |
| Numéro, date d'émission, type de document, devise | BR-02 à BR-05 |
| Nom, adresse et pays du vendeur et de l'acheteur | BR-06 à BR-11 |
| Totaux présents, au moins une ligne | BR-12 à BR-16 |
| Somme des lignes = total des lignes | BR-CO-10 |
| Total des lignes − remises + frais = total hors taxe | BR-CO-13 |
| Somme de la TVA par taux = total de TVA | BR-CO-14 |
| Hors taxe + TVA = TTC | BR-CO-15 |
| TTC − déjà payé + arrondi = montant à payer | BR-CO-16 |
| TVA de chaque taux = base × taux | BR-CO-17 |
| Motif d'exonération quand il n'y a pas de TVA | BR-E-10, BR-AE-10, BR-IC-10, BR-G-10, BR-O-10 |
| Échéance ou conditions de paiement quand il reste à payer | BR-CO-25 |
| SIREN du vendeur (clé de contrôle), numéro de TVA (clé), cohérence des deux | art. 242 nonies A, annexe II du CGI |
| SIREN de l'acheteur, mention de la réforme | art. 242 nonies A, annexe II du CGI |
| Pénalités de retard, indemnité de 40 €, escompte | art. L. 441-9 du code de commerce |

Deux niveaux : une **anomalie** est une règle écrite non respectée ; un **point à vérifier** est ce que la facture seule ne permet pas de trancher.

## Ce qu'il ne fait pas

Il ne valide pas le fichier contre les schémas XSD ni contre toutes les règles Schematron de l'EN 16931, et ne certifie pas la conformité PDF/A-3 (pour cela : veraPDF). Il ne lit pas encore la syntaxe UBL. Il ne remplace pas les contrôles de votre plateforme agréée.

## Questions fréquentes

**Qu'est-ce qu'une facture Factur-X ?**
Un PDF lisible par une personne, au format d'archivage PDF/A-3, qui contient en pièce jointe un fichier XML (`factur-x.xml`) avec les mêmes données, lisibles par un logiciel. C'est l'un des trois formats de la réforme française de la facturation électronique, avec UBL et CII.

**Comment extraire le XML d'une Factur-X ?**
`npx verificateur-facturx facture.pdf --xml > factur-x.xml`, ou dans le navigateur avec la fonction `extraireXmlDuPdf`.

**Quel profil choisir ?**
MINIMUM et BASIC WL ne portent pas les lignes de la facture. Pour une facture complète, prenez BASIC, EN 16931 ou EXTENDED.

**Un PDF envoyé par e-mail est-il une facture électronique ?**
Non. Sans données structurées (Factur-X, UBL ou CII), c'est un PDF simple : le vérificateur le signale.

**Mes factures partent-elles quelque part ?**
Non. Le vérificateur ne fait aucun appel réseau.

## English

Free, open-source **Factur-X** checker: extracts the embedded XML (CII) from a Factur-X / ZUGFeRD PDF/A-3 invoice and checks EN 16931 business rules (BR-01 to BR-16, BR-CO-10 to BR-CO-17, BR-CO-25) plus French mandatory mentions. No dependencies, no PDF library; runs in Node.js and in the browser; nothing is uploaded. Usage: `npx verificateur-facturx invoice.pdf` or `--xml` to extract the XML.

## Voir aussi

[verificateur-fec](https://github.com/baptistekabel/verificateur-fec) : le même principe pour le fichier des écritures comptables (FEC).

## Licence

MIT. Fait par [Lebak, la compta qui a du métier](https://lebak.fr) : comptabilité en ligne pour les TPE, les indépendants et les cabinets.
