/** Reserve the user-authorized tab before any asynchronous snapshot read. */
export function reserveConsultationPdfViewer() {
  if (typeof window === 'undefined') return null;
  let viewer = null;
  try {
    viewer = window.open('about:blank', '_blank');
    if (viewer) {
      viewer.opener = null;
      viewer.document.title = 'Conferindo dados para o PDF';
      viewer.document.body.textContent = 'Conferindo os dados atuais antes de preparar o PDF…';
    }
    return viewer;
  } catch {
    if (viewer && !viewer.closed) viewer.close();
    return null;
  }
}
