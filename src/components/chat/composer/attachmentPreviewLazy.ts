import { lazyPreload } from '../../../lib/lazyPreload';

/** Shared lazy entry so composer chips and sent message chips open one preloaded preview chunk. */
export const AttachmentPreviewLazy = lazyPreload(() => import('./AttachmentPreviewDialog'));
export const preloadAttachmentPreview = AttachmentPreviewLazy.preload;
