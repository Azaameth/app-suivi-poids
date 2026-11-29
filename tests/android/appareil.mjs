// Pilotage d'un émulateur Android pour les tests de bout en bout de l'APK de dev :
// adb, écran système lu par uiautomator, empreintes simulées (`adb emu finger`), WebView de
// l'appli pilotée par Playwright (protocole de débogage de Chrome).
//
// ⚠️ Émulateur uniquement : `preparerAppareil` efface le verrouillage de l'écran et donc toutes
// les empreintes. Refus net sur un vrai téléphone.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SDK = process.env.ANDROID_HOME ?? join(homedir(), 'Android/Sdk')
const ADB = join(SDK, 'platform-tools/adb')
const APP = 'io.github.azaameth.machimoto'
const PIN = '1234'
const PORT_CDP = 9223
/** Playwright hors du projet (comme voir-appli) : `playwright` seul, sans navigateur, suffit ici. */
const PLAYWRIGHT = process.env.PLAYWRIGHT_DIR ?? join(homedir(), '.cache/claude-machimoto/playwright')

const pause = (ms) => new Promise((r) => setTimeout(r, ms))

export function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Comme `adb`, mais une commande en échec (code non nul) renvoie une chaîne vide. */
function adbOuRien(...args) {
  try {
    return adb(...args)
  } catch {
    return ''
  }
}

/** Attend que `condition()` soit vraie (essais répétés), sinon échoue avec `message`. */
export async function attendre(condition, message, delai = 20_000) {
  const fin = Date.now() + delai
  for (;;) {
    if (await condition()) return
    if (Date.now() > fin) throw new Error(`Délai dépassé : ${message}`)
    await pause(500)
  }
}

/** Éléments de l'écran (système compris) : textes, identifiant, centre. */
function ecran() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml')
  const xml = adb('exec-out', 'cat', '/sdcard/ui.xml')
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const attr = (nom) => n.match(new RegExp(` ${nom}="([^"]*)"`))?.[1] ?? ''
    const [x1, y1, x2, y2] = attr('bounds').match(/\d+/g).map(Number)
    return {
      textes: [attr('text'), attr('content-desc')].filter(Boolean),
      id: attr('resource-id'),
      centre: [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)],
    }
  })
}

const trouver = (elements, motif) =>
  elements.find((e) => e.textes.some((t) => motif.test(t)) || motif.test(e.id))

function taper(element) {
  adb('shell', 'input', 'tap', ...element.centre.map(String))
}

/** Doigt `id` posé puis levé sur le capteur simulé (1 = enregistré par preparerAppareil). */
export async function doigt(id) {
  adb('emu', 'finger', 'touch', String(id))
  await pause(400)
  adb('emu', 'finger', 'remove', String(id))
  await pause(400)
}

/**
 * Doigt reconnu : posé jusqu'à ce que la fenêtre d'empreinte se ferme. Sur un émulateur lent
 * (CI), la fenêtre s'affiche avant que le capteur écoute : un premier contact peut se perdre.
 */
export async function doigtAccepte(id) {
  for (let essai = 0; essai < 6; essai++) {
    await doigt(id)
    const ferme = await attendre(() => !inviteAffichee(), '', 4000).then(
      () => true,
      () => false,
    )
    if (ferme) return
  }
  throw new Error(`Doigt ${id} jamais accepté.\nÀ l'écran : ${textesEcran()}`)
}

/** La fenêtre d'empreinte d'Android (BiometricPrompt) est-elle affichée ? */
export const inviteAffichee = () => trouver(ecran(), /biometric_prompt/) !== undefined

/** Textes visibles à l'écran (système compris), pour les messages d'échec. */
export const textesEcran = () => [...new Set(ecran().flatMap((e) => e.textes))].join(' | ')

export async function attendreInvite(delai) {
  try {
    await attendre(inviteAffichee, "fenêtre d'empreinte d'Android", delai)
  } catch (erreur) {
    erreur.message += `\nÀ l'écran : ${textesEcran()}`
    throw erreur
  }
}

/** Bouton « Utiliser ma phrase secrète » de la fenêtre d'empreinte. */
export async function annulerInvite() {
  const bouton = trouver(ecran(), /button_negative/)
  if (!bouton) throw new Error("Pas de bouton « phrase » dans la fenêtre d'empreinte")
  taper(bouton)
  await attendre(() => !inviteAffichee(), "fermeture de la fenêtre d'empreinte")
}

/**
 * Enregistre l'empreinte du doigt `id` par les Réglages d'Android (écrans de l'émulateur, en
 * anglais) : code, présentation, puis contacts répétés jusqu'à « Fingerprint added ».
 */
export async function enregistrerEmpreinte(id) {
  adb('shell', 'am', 'start', '-a', 'android.settings.FINGERPRINT_ENROLL')
  const fin = Date.now() + 90_000
  while (Date.now() < fin) {
    await pause(800)
    const elements = ecran()
    const fait = trouver(elements, /^DONE$/i)
    if (fait && trouver(elements, /Fingerprint added/i)) {
      taper(fait)
      await pause(800)
      return
    }
    if (trouver(elements, /Enter your device PIN|Confirm your PIN|Re-enter your PIN/i)) {
      adb('shell', 'input', 'text', PIN)
      adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
      continue
    }
    const suite = trouver(elements, /^(MORE|I AGREE|AGREE|NEXT|START)$/i)
    if (suite) {
      taper(suite)
      continue
    }
    if (trouver(elements, /sensor|finger|Lift|Touch/i)) await doigt(id)
  }
  throw new Error(`Empreinte ${id} non enregistrée en 90 s`)
}

/** Émulateur propre : code PIN neuf (efface les anciennes empreintes), empreinte du doigt 1. */
export async function preparerAppareil() {
  const serie = adb('get-serialno').trim()
  if (adb('shell', 'getprop', 'ro.kernel.qemu').trim() !== '1' && !serie.startsWith('emulator-')) {
    throw new Error(`${serie} n'est pas un émulateur : refus (le test efface le verrouillage).`)
  }
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
  adbOuRien('shell', 'locksettings', 'clear', '--old', PIN) // sans code existant : rien à effacer
  adb('shell', 'locksettings', 'set-pin', PIN)
  adb('shell', 'wm', 'dismiss-keyguard')
  await enregistrerEmpreinte(1)
}

/** Efface les données de l'appli (comptes, clé du Keystore conservée, préférences). */
export function effacerAppli() {
  adb('shell', 'pm', 'clear', APP)
}

let navigateur
let pidBranche = ''

/** Branche Playwright sur la WebView du processus courant de l'appli. */
async function brancher() {
  let socket
  await attendre(() => {
    pidBranche = adbOuRien('shell', 'pidof', APP).trim()
    socket =
      pidBranche &&
      adb('shell', 'cat', '/proc/net/unix').match(`webview_devtools_remote_${pidBranche}`)
    return Boolean(socket)
  }, 'WebView débogable (APK de debug installé ?)')
  adb('forward', `tcp:${PORT_CDP}`, `localabstract:${socket[0]}`)
  const { chromium } = createRequire(join(PLAYWRIGHT, 'package.json'))('playwright')
  await attendre(async () => {
    navigateur = await chromium.connectOverCDP(`http://127.0.0.1:${PORT_CDP}`).catch(() => null)
    return navigateur?.contexts()[0]?.pages().length > 0
  }, 'connexion à la WebView')
  const page = navigateur.contexts()[0].pages()[0]
  await page.waitForLoadState('domcontentloaded')
  return page
}

/**
 * (Re)lance l'appli à froid et renvoie la page de sa WebView, pilotable par Playwright.
 * Un démarrage à froid redemande l'empreinte, comme une vraie réouverture.
 */
export async function ouvrirAppli() {
  await navigateur?.close().catch(() => {})
  adb('shell', 'am', 'force-stop', APP)
  adbOuRien('logcat', '-c')
  adb('shell', 'monkey', '-p', APP, '-c', 'android.intent.category.LAUNCHER', '1')
  return brancher()
}

/**
 * Page fermée en cours de test : si l'appli tourne toujours dans le même processus, ce n'est que
 * la connexion de débogage qui a lâché (émulateur lent) → on se rebranche. Sinon l'appli a été
 * tuée ou a planté : échec, avec les lignes utiles du journal d'Android.
 */
export async function rebrancher() {
  const pid = adbOuRien('shell', 'pidof', APP).trim()
  if (pid && pid === pidBranche) {
    console.log('⚠ connexion à la WebView perdue, appli toujours vivante : rebranchement')
    await navigateur?.close().catch(() => {})
    return brancher()
  }
  const journal = adbOuRien('logcat', '-d')
    .split('\n')
    .filter((l) => /FATAL|AndroidRuntime|lowmemorykiller|Killing \d+:io\.github|has died|ANR in/.test(l))
    .slice(-15)
    .join('\n')
  throw new Error(`L'appli s'est arrêtée (pid ${pidBranche} → ${pid || 'aucun'}).\n${journal}`)
}

/** Attend `action(page)` ; si la page se ferme en route, se rebranche une fois (voir rebrancher). */
export async function avecRebranchement(page, action) {
  try {
    await action(page)
    return page
  } catch (erreur) {
    if (!/has been closed/.test(erreur.message)) throw erreur
    const nouvelle = await rebrancher()
    await action(nouvelle)
    return nouvelle
  }
}

export async function fermer() {
  await navigateur?.close().catch(() => {})
  adbOuRien('forward', '--remove', `tcp:${PORT_CDP}`)
}
