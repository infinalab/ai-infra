import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react';
import { l, useT } from '@/app/i18n';
import { ui } from '@/content/common';
import { panelById } from '@/labs/registry';

/** Keeps one failing panel from taking the whole page down. */
class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Render a lab panel by id, loading its code on demand. */
export function Panel({ id }: { id: string }) {
  const t = useT();
  const def = panelById(id);
  const Comp = useMemo(() => (def ? lazy(def.load) : null), [def]);
  if (!def || !Comp)
    return (
      <p className="muted" data-panel-missing={id}>
        {t(l('这个实验面板不存在。', 'This lab panel does not exist.'))}
      </p>
    );
  return (
    <Boundary
      key={id}
      fallback={
        <p className="muted" role="alert" data-panel-error={id}>
          {t(l('这个实验面板加载失败。重置配置或刷新页面后再试。', 'This lab panel failed to load. Reset its configuration or reload the page.'))}
        </p>
      }
    >
      <Suspense
        fallback={
          <p className="muted" data-panel-loading>
            {t(ui.loading)}
          </p>
        }
      >
        <Comp />
      </Suspense>
    </Boundary>
  );
}
