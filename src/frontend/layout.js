import { xcss } from '@forge/react';

// Panel zakladki (TabPanel) nie rozciaga zawartosci, a iframe Frame bez szerokosci rodzica ma domyslne 300 px - stad
// siatka na 1/4 ekranu (FRG-22). Pelna szerokosc dla zawartosci zakladek i dla Frame.
export const FULL_WIDTH = xcss({ width: '100%' });
