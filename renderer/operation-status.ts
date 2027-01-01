/** One live region is shared by project refreshes and app launches. */
export function createOperationStatus(
  status: Pick<HTMLElement, 'dataset' | 'textContent'>,
  t: (message: string) => string,
) {
  let latest = 0;
  function announce(message: string) {
    if (message) status.dataset.i18n = message;
    else delete status.dataset.i18n;
    status.textContent = message ? t(message) : '';
  }
  return (message: string) => {
    const request = ++latest;
    announce(message);
    return (next: string) => {
      if (request === latest) announce(next);
    };
  };
}
