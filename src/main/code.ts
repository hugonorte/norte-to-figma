import type { MainToUi, UiToMain } from '../shared/types';
import { buildDocuments } from './build';
import { makeT } from '../shared/i18n';

figma.showUI(__html__, { width: 340, height: 600, themeColors: true });

const post = (msg: MainToUi) => figma.ui.postMessage(msg);

figma.ui.onmessage = async (msg: UiToMain) => {
  if (msg.type === 'resize') {
    figma.ui.resize(msg.width, msg.height);
    return;
  }
  if (msg.type === 'notify') {
    figma.notify(msg.message, { error: !!msg.error });
    return;
  }
  if (msg.type === 'build') {
    const t = makeT(msg.options.lang ?? 'en');
    try {
      const { nodes, warnings } = await buildDocuments(msg.documents, msg.options, (m) => post({ type: 'progress', message: m }));
      const summary = t('done', { n: nodes.length }) + (warnings.length ? `\n\n${t('warningsTitle')}\n• ${warnings.join('\n• ')}` : '');
      post({ type: 'done', message: summary });
      figma.notify(t('notifyDone', { n: nodes.length }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      post({ type: 'error', message });
      figma.notify(t('notifyFailed', { message }), { error: true });
    }
  }
};
