import { Component, useCallback, useState, type ComponentType, type ReactNode } from 'react'
import { attachSidebar } from './sidebar-adapter.mjs'
import { watchHostReady } from './host-readiness.mjs'
import { WorkspaceBrowser } from './vendor/workspace/rows/WorkspaceBrowser.tsx'
import type { WorkspaceBrowserProps } from './vendor/workspace/contract/slots.ts'
import sidebarCss from './generated-sidebar-css'

const namespace = 'recentWorkSort'
const preferenceKey = 'dsh-recent-work-sort.order.v1'
const labels = {
  en: { recentWork: 'Recent work' },
  zh: { recentWork: '最近工作' },
  ja: { recentWork: '最近の作業' },
  es: { recentWork: 'Actividad reciente' },
  fr: { recentWork: 'Travail récent' },
  de: { recentWork: 'Letzte Arbeit' },
  ru: { recentWork: 'Недавняя работа' },
  pt: { recentWork: 'Atividade recente' },
}

function loadPreference(): boolean {
  try {
    return localStorage.getItem(preferenceKey) === 'work'
  } catch {
    return false
  }
}

class SidebarFallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(cause: unknown): void {
    console.warn('Recent work sort: restored the built-in sidebar', cause)
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function RecentWorkBrowser(props: WorkspaceBrowserProps & { recentWorkLabel: string }) {
  const [workOrderEnabled, setEnabled] = useState(loadPreference)
  const setWorkOrderEnabled = useCallback((enabled: boolean) => {
    setEnabled(enabled)
    try {
      if (enabled) localStorage.setItem(preferenceKey, 'work')
      else localStorage.removeItem(preferenceKey)
    } catch {
      // The current setting still works when browser persistence is disabled.
    }
  }, [])
  return (
    <>
      <style>{sidebarCss}</style>
      <WorkspaceBrowser {...props} workOrderEnabled={workOrderEnabled} setWorkOrderEnabled={setWorkOrderEnabled} />
    </>
  )
}

export const inject = ['slots', 'locale', 'remote', 'remote.pluginInventory']

export function apply(ctx: any) {
  ctx.effect(() => ctx.locale.register(namespace, labels), 'recent work sort: translations')
  const t = ctx.locale.bind(namespace)
  ctx.effect(() => watchHostReady(ctx, () => attachSidebar(ctx.slots, (Official: ComponentType<WorkspaceBrowserProps>) => {
    return function RecentWorkSidebar(props: WorkspaceBrowserProps) {
      return (
        <SidebarFallback fallback={<Official {...props} />}>
          <RecentWorkBrowser {...props} recentWorkLabel={t('recentWork')} />
        </SidebarFallback>
      )
    }
  })), 'recent work sort: sidebar')
}
