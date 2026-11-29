import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { AuthUser } from '../../core'
import { SuggestionButton } from '../suggestions/SuggestionButton'
import { SyncIndicator } from '../sync/SyncIndicator'
import { Mascotte } from '../commun/Mascotte'
import { ProfileMenu } from './ProfileMenu'

/**
 * Bandeau du haut : nom de l'appli, état de synchro, profil, et navigation (`nav`). Une seule
 * zone collante et opaque : le contenu ne se voit jamais défiler dessous (bloc 2.7).
 * Sur mobile, la navigation est sortie du bandeau et fixée en bas (CSS).
 */
export function AppHeader({
  user,
  onLock,
  onSettings,
  nav,
}: {
  user?: AuthUser | null
  onLock?: () => void
  onSettings?: () => void
  nav?: ReactNode
}) {
  const titre = useRef<HTMLSpanElement>(null)
  const deuxLignes = useTitreSurDeuxLignes(titre)
  return (
    <header className="app-header">
      <div className="barre-haut">
        <h1 data-deux-lignes={deuxLignes || undefined}>
          <Mascotte taille={30} />
          <span ref={titre}>Professeur Machimoto</span>
        </h1>
        {user && (
          <div className="row">
            <SyncIndicator />
            <SuggestionButton user={user} />
            <ProfileMenu user={user} onLock={onLock} onSettings={onSettings} />
          </div>
        )}
      </div>
      {nav}
    </header>
  )
}

/**
 * Vrai quand le titre passe sur plusieurs lignes (écran étroit, texte agrandi d'Android) : la
 * mascotte grandit alors à la hauteur des deux lignes (CSS). Pas en CSS seul : une icône à la
 * hauteur du titre réduit sa largeur, il s'allonge, l'icône regrandit… (boucle constatée).
 * Pas d'oscillation : agrandir l'icône ne peut que garder le titre sur deux lignes.
 */
function useTitreSurDeuxLignes(titre: RefObject<HTMLSpanElement | null>) {
  const [deuxLignes, setDeuxLignes] = useState(false)
  useLayoutEffect(() => {
    const el = titre.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const mesurer = () => {
      // Une ligne ≈ 1,2 × la taille du texte (line-height « normal »), deux lignes ≈ 2,4 ×.
      setDeuxLignes(el.offsetHeight > parseFloat(getComputedStyle(el).fontSize) * 1.8)
    }
    const observateur = new ResizeObserver(mesurer)
    observateur.observe(el)
    return () => observateur.disconnect()
  }, [titre])
  return deuxLignes
}
