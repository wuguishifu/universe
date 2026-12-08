import { useEffect, useState } from 'react';

import { onWindowVisibility } from '../lib/commands';

/**
 * Whether the window is shown: false while it's hidden in the tray, so polling can stop. (A page
 * whose window is closed instead isn't running at all.)
 */
export function useWindowVisible() {
  const [visible, setVisible] = useState(true);
  useEffect(() => onWindowVisibility(setVisible), []);
  return visible;
}
