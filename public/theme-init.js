// Run before styles paint. The signed-in account remains the source of truth.
(() => {
  let preference = 'system';
  try {
    const saved = localStorage.getItem('workspace.appearance');
    if (
      saved === 'light' ||
      saved === 'dark' ||
      saved === 'slate' ||
      saved === 'black' ||
      saved === 'grey'
    )
      preference = saved;
  } catch {
    // Appearance still works when browser storage is unavailable.
  }
  const theme =
    preference === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
})();
