// Parcours de l'empreinte sur Android (#92, D68 à D70), de bout en bout : APK de dev, émulateurs
// Firebase, émulateur Android avec empreinte simulée. Lancé par `npm run test:android`.
// Les tests s'enchaînent (même compte, même appareil) : l'ordre compte.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  annulerInvite,
  attendreInvite,
  avecRebranchement,
  doigt,
  doigtAccepte,
  effacerAppli,
  enregistrerEmpreinte,
  fermer,
  inviteAffichee,
  ouvrirAppli,
  preparerAppareil,
} from './appareil.mjs'

const PHRASE = 'cheval agrafe batterie'
const MOT_DE_PASSE = 'motdepasse-android'
const EMAIL = `empreinte-${Date.now()}@exemple.test`
const POIDS = '72,4'
const DELAI = { timeout: 180_000 }

let page

/** Tableau de bord ; `page` est remplacée si la connexion à la WebView a dû être refaite. */
const tableauDeBord = async () => {
  page = await avecRebranchement(page, (p) =>
    p.getByRole('heading', { name: 'Tableau de bord' }).waitFor({ timeout: 60_000 }),
  )
}

/** Tableau de bord avec la pesée : la clé rendue par le téléphone déchiffre bien les données. */
async function donneesLisibles() {
  await tableauDeBord()
  await page.getByText(`${POIDS} kg`).first().waitFor({ timeout: 20_000 })
}

async function phraseSecrete() {
  await page.getByLabel('Phrase secrète').fill(PHRASE)
  await page.getByRole('button', { name: 'Déverrouiller', exact: true }).click()
}

/** Après la phrase, Android propose de conserver la clé : on accepte avec le doigt 1. */
async function conserverAvecLeDoigt() {
  await attendreInvite()
  await doigtAccepte(1)
}

before(async () => {
  await preparerAppareil()
  effacerAppli()
}, DELAI)

after(fermer)

test('création du compte et du coffre : la clé est confiée à l’empreinte', DELAI, async () => {
  page = await ouvrirAppli()
  await page.getByRole('button', { name: 'Utiliser un e-mail' }).click()
  await page.getByRole('button', { name: 'Créer un compte' }).click()
  await page.getByRole('textbox', { name: 'E-mail' }).fill(EMAIL)
  await page.getByLabel('Mot de passe', { exact: true }).fill(MOT_DE_PASSE)
  await page.getByLabel('Confirmation').fill(MOT_DE_PASSE)
  await page.getByRole('button', { name: 'Créer mon compte' }).click()
  await page.getByRole('heading', { name: 'Choisis ta phrase secrète' }).waitFor()
  await page.getByLabel('Phrase secrète').fill(PHRASE)
  await page.getByLabel('Confirmation').fill(PHRASE)
  await page.getByRole('button', { name: 'Créer mon coffre' }).click()
  await conserverAvecLeDoigt()
  await page.getByRole('heading', { name: 'Ton code de secours' }).waitFor({ timeout: 60_000 })
  await page.getByLabel('J’ai rangé mon code en lieu sûr').check()
  await page.getByRole('button', { name: 'Continuer' }).click()
  await tableauDeBord()

  await page.getByRole('button', { name: /Saisir ma première pesée/ }).click()
  const fenetre = page.getByRole('dialog', { name: 'Pesée du jour' })
  await fenetre.getByLabel('Poids (kg)').fill(POIDS)
  await fenetre.getByRole('button', { name: /Ajouter|Enregistrer/ }).click()
  await donneesLisibles()
})

test('réouverture : empreinte demandée d’office, coffre ouvert sans la phrase', DELAI, async () => {
  page = await ouvrirAppli()
  await attendreInvite()
  await doigtAccepte(1)
  await donneesLisibles()
})

test('doigt inconnu : refusé, le coffre reste verrouillé', DELAI, async () => {
  page = await ouvrirAppli()
  await attendreInvite()
  await doigt(2)
  await page.waitForTimeout(1500)
  assert.ok(inviteAffichee(), 'la fenêtre d’empreinte reste ouverte')
  assert.ok(await page.getByRole('heading', { name: 'Coffre verrouillé' }).isVisible())
  await doigtAccepte(1)
  await donneesLisibles()
})

test('🔒 Verrouiller : l’empreinte suffit à rouvrir (D70)', DELAI, async () => {
  await page.getByRole('button', { name: /^Profil de/ }).click()
  await page.getByRole('button', { name: '🔒 Verrouiller' }).click()
  await attendreInvite()
  await doigtAccepte(1)
  await donneesLisibles()
})

test('« Utiliser ma phrase secrète » : la phrase déverrouille toujours', DELAI, async () => {
  page = await ouvrirAppli()
  await attendreInvite()
  await annulerInvite()
  await phraseSecrete()
  // La clé est déjà conservée : pas de nouvelle demande d'empreinte attendue, mais tolérée.
  if (await attendreInvite(5000).then(() => true, () => false)) await doigtAccepte(1)
  await donneesLisibles()
})

test('empreinte ajoutée au téléphone : clé invalidée, phrase, puis clé reconservée', DELAI, async () => {
  await enregistrerEmpreinte(2)
  page = await ouvrirAppli()
  await page.getByText('Les empreintes du téléphone ont changé').waitFor({ timeout: 60_000 })
  await phraseSecrete()
  await conserverAvecLeDoigt()
  await donneesLisibles()

  // La nouvelle clé répond aussi au doigt ajouté.
  page = await ouvrirAppli()
  await attendreInvite()
  await doigtAccepte(2)
  await donneesLisibles()
})

test('déconnexion : la clé est oubliée, la phrase est redemandée', DELAI, async () => {
  await page.getByRole('button', { name: /^Profil de/ }).click()
  await page.getByRole('button', { name: '🚪 Se déconnecter' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '🚪 Se déconnecter' }).click()

  await page.getByRole('button', { name: 'Utiliser un e-mail' }).click()
  await page.getByRole('textbox', { name: 'E-mail' }).fill(EMAIL)
  await page.getByLabel('Mot de passe', { exact: true }).fill(MOT_DE_PASSE)
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click()
  await page.getByText('Re-bonjour ! Ta phrase secrète, et on reprend.').waitFor({ timeout: 60_000 })
  assert.equal(await page.getByRole('button', { name: /Déverrouiller avec l’empreinte/ }).count(), 0)
  assert.ok(!inviteAffichee(), 'aucune demande d’empreinte après la reconnexion')

  await phraseSecrete()
  await conserverAvecLeDoigt()
  await donneesLisibles()
})
