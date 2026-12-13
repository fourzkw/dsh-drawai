// Shared navigation for the two /styles/ pages. Keep links relative for project Pages.
const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  next: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  back: '<path d="M20 12H4m7 7-7-7 7-7"/>',
  more: '<path d="m9 5 7 7-7 7"/>',
  play: '<path d="M6 4v16l13-8z" fill="currentColor"/>',
  mark: '<path d="M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4.5L5 21z"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
  book: '<path d="M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1zm0 0v14"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
};
export function icon(name) {
  if (!paths[name]) throw new Error('Unknown icon ' + name);
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}
export function common(guide = false) {
  const root = guide ? '../../' : '../';
  const styles = guide ? '../' : './';
  const docs = guide ? './' : 'guide/';
  const install = guide ? '#ch-1-2' : '../#install';
  const github = 'https://github.com/fourzkw/dsh-drawai';
  return {
    NAV: `<header class="topbar" id="top">
      <nav class="wrap nav-row" aria-label="主导航">
        <a class="brand" href="${root}" aria-label="DrawAI 产品首页"><img src="${styles}site/favicon.svg" width="34" height="34" alt="">DrawAI</a>
        <div class="nav-links" id="nav-links">
          <a href="${root}">产品首页</a>
          <a href="${styles}"${guide ? '' : ' aria-current="page"'}>风格放映室</a>
          <a href="${docs}"${guide ? ' aria-current="page"' : ''}>使用指南</a>
          <a href="${guide ? '../' : ''}#template">制作模板</a>
          <a class="github" href="${github}">GitHub ↗</a>
        </div>
        <a class="install" href="${install}">${icon('download')}安装 DrawAI</a>
        <button class="menu" type="button" aria-label="主导航" aria-controls="nav-links" aria-expanded="false" hidden>${icon('menu')}</button>
      </nav>
    </header>`,
    FOOTER: `<footer class="wrap site-footer">
      <a href="${root}" class="home-link"><img width="24" height="24" src="${styles}site/favicon.svg" alt="">DrawAI</a>
      <a href="${styles}">风格放映室</a><a href="${docs}">使用指南</a>
      <a href="${styles}THIRD_PARTY_NOTICES.md">第三方声明</a>
      <a href="${github}/issues">反馈问题 ↗</a>
    </footer>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>`,
    SEARCH_ICON: icon('search'),
    BACK_ICON: icon('back'),
    NEXT_ICON: icon('next'),
    MARK_ICON: icon('mark'),
    BOOK_ICON: icon('book'),
    CLOSE_ICON: icon('close'),
  };
}
