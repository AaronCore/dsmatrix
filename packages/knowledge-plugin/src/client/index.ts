/**
 * Client entry for `@dsmatrix/plugin-knowledge`.
 * Explicitly mounts the Typert Remote contribution before registering UI
 * extension points (input toolbar/dock, `@` trigger source, file share menu,
 * and right sidebar tab).
 */

import {
  createKnowledgeRemoteContribution, KNOWLEDGE_TAB_ID, KNOWLEDGE_TAB_KIND,
} from '../shared/types.ts'
import { registerKnowledgeAtSource } from './at-source.ts'
import { AttachDock } from './components/AttachDock.tsx'
import { AttachPicker } from './components/AttachPicker.tsx'
import { KnowledgePanel } from './components/KnowledgePanel.tsx'
import { registerShareContextMenu } from './context-menu.ts'
import { en, NS, zh } from './locales.ts'
import { KnowledgeClientStore } from './store.ts'
import { ensureStyles } from './styles.ts'
import type { FiberLike, KnowledgeClientContext, TranslateFn } from './types.ts'

export const inject = ['remote', 'slots', 'locale']

async function disposeFiber(handle: FiberLike): Promise<void> {
  if (typeof handle === 'function') {
    await handle()
    return
  }
  await handle.dispose()
}

export async function apply(ctx: KnowledgeClientContext): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(createKnowledgeRemoteContribution())
  const childFibers: FiberLike[] = []

  const mountUi = (childCtx: KnowledgeClientContext) => {
    const disposers: Array<() => void> = []
    const fibers: FiberLike[] = []
    disposers.push(ensureStyles())
    disposers.push(childCtx.locale.register(NS, { zh, en }))
    const t = childCtx.locale.bind(NS)
    const store = new KnowledgeClientStore(childCtx)
    void store.start()
    disposers.push(() => { void store.dispose() })

    disposers.push(childCtx.slots.inject('conversation.input.left', () => childCtx.slots.register({
      name: 'conversation.input.left',
      id: 'dsmatrix-knowledge.attach',
      order: 60,
      locale: NS,
      inject: (sessionId: string) => ({ sessionId, ctx: childCtx, store }),
    }, AttachPicker)))

    disposers.push(childCtx.slots.inject('conversation.input.dock', () => childCtx.slots.register({
      name: 'conversation.input.dock',
      id: 'dsmatrix-knowledge.dock',
      order: 60,
      locale: NS,
      inject: (sessionId: string) => ({ sessionId, ctx: childCtx, store }),
    }, AttachDock)))

    fibers.push(childCtx.inject(['inputTriggers'], (triggerCtx) => registerKnowledgeAtSource(triggerCtx)))
    fibers.push(childCtx.inject(['contextMenus'], (menuCtx) => registerShareContextMenu(menuCtx, store, t)))
    fibers.push(childCtx.inject(['sidebarRightTabs'], (tabCtx) => {
      const tabDisposers: Array<() => void> = []
      const rightTabs = tabCtx.sidebarRightTabs
      if (rightTabs === undefined) return
      tabDisposers.push(rightTabs.register({
        id: KNOWLEDGE_TAB_ID,
        kind: KNOWLEDGE_TAB_KIND,
        title: () => t('panel.title'),
        guide: [{ id: 'knowledge', order: 50, title: () => t('panel.title') }],
      }))
      tabDisposers.push(tabCtx.slots.inject('sidebar.right.pane.tab', () => tabCtx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: KNOWLEDGE_TAB_ID,
        locale: NS,
        inject: () => ({ ctx: tabCtx, store }),
      }, KnowledgePanel)))
      tabDisposers.push(tabCtx.slots.inject('sidebar.right.pane.tab.title', () => tabCtx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: KNOWLEDGE_TAB_ID,
        locale: NS,
      }, ({ t: tabT }: { t: TranslateFn }) => tabT('panel.title'))))
      return () => {
        for (const dispose of tabDisposers.reverse()) dispose()
      }
    }))

    return () => {
      for (const fiber of fibers.reverse()) void disposeFiber(fiber)
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  childFibers.push(ctx.inject(['remote.knowledge', 'slots', 'locale'], mountUi))

  return async () => {
    try {
      for (const fiber of childFibers.reverse()) {
        try {
          await disposeFiber(fiber)
        } catch {
          // Continue cleanup to release remote mount.
        }
      }
    } finally {
      await unmountRemote()
    }
  }
}
