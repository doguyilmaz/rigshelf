try {
  const theme = localStorage.getItem('rigshelf-site-theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
} catch {
  // System colors work without browser storage.
}
