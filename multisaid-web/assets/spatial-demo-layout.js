// Demo navigation markup and menu behavior, wired to the live MultiSAID routes.
(() => {
  const h = document.querySelector("[data-st-demo-header]");
  if (!h) return;
  h.innerHTML = `
<div class="container">
<a aria-label="MultiSAID home" class="site-logo" href="/">MultiSAID</a>
<nav aria-label="Primary navigation" class="main-nav" id="site-navigation">
<div class="nav-drawer__header">
<span class="nav-drawer__title">Menu</span>
<button aria-label="Close navigation menu" class="nav-drawer__close" type="button">
<span aria-hidden="true">×</span>
</button>
</div>
<a class="main-nav__link" href="/"><svg class="main-nav__icon main-nav__icon--home" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M224,120v96a8,8,0,0,1-8,8H160a8,8,0,0,1-8-8V164a4,4,0,0,0-4-4H108a4,4,0,0,0-4,4v52a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V120a16,16,0,0,1,4.69-11.31l80-80a16,16,0,0,1,22.62,0l80,80A16,16,0,0,1,224,120Z"/></svg><span>Home</span></a><a class="main-nav__link" href="/browse.jsp"><svg class="main-nav__icon main-nav__icon--browse" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128,24C74.17,24,32,48.6,32,80v96c0,31.4,42.17,56,96,56s96-24.6,96-56V80C224,48.6,181.83,24,128,24Zm80,104c0,9.62-7.88,19.43-21.61,26.92C170.93,163.35,150.19,168,128,168s-42.93-4.65-58.39-13.08C55.88,147.43,48,137.62,48,128V111.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64Zm-21.61,74.92C170.93,211.35,150.19,216,128,216s-42.93-4.65-58.39-13.08C55.88,195.43,48,185.62,48,176V159.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64V176C208,185.62,200.12,195.43,186.39,202.92Z"/></svg><span>scRNA-seq</span></a>
<div class="main-nav__item">
<button aria-controls="navigate-menu" aria-expanded="false" aria-haspopup="true" class="main-nav__link main-nav__menu-toggle" type="button"><span class="main-nav__label"><svg class="main-nav__icon main-nav__icon--navigate" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm51.58,57.79-32,64a4.08,4.08,0,0,1-1.79,1.79l-64,32a4,4,0,0,1-5.37-5.37l32-64a4.08,4.08,0,0,1,1.79-1.79l64-32A4,4,0,0,1,179.58,81.79Z"/></svg><span>Navigate</span></span></button>
<div aria-label="Navigate" class="main-nav__dropdown main-nav__dropdown--navigate" id="navigate-menu" role="menu">
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/gene-search.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--search" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M168,112a56,56,0,1,1-56-56A56,56,0,0,1,168,112Zm61.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88,88,0,1,1,11.32-11.31l50.06,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z"/></svg><span>Search Marker</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/deg-search.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--deg" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1,0-16h8V136a8,8,0,0,1,8-8H72a8,8,0,0,1,8,8v64H96V88a8,8,0,0,1,8-8h32a8,8,0,0,1,8,8V200h16V40a8,8,0,0,1,8-8h40a8,8,0,0,1,8,8V200h8A8,8,0,0,1,232,208Z"/></svg><span>Search DEG</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/compare.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--compare" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M42.34,85.66a8,8,0,0,1,0-11.32l32-32A8,8,0,0,1,88,48V72H208a8,8,0,0,1,0,16H88v24a8,8,0,0,1-13.66,5.66Zm171.32,84.68-32-32A8,8,0,0,0,168,144v24H48a8,8,0,0,0,0,16H168v24a8,8,0,0,0,13.66,5.66l32-32A8,8,0,0,0,213.66,170.34Z"/></svg><span>Compare conditions</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/featureplot.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--expression" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm-4.78,91.44c-16.68,35-31.06,50.56-46.65,50.56-19.68,0-31.39-24.56-43.79-50.56C112,113,101,90,91.43,90c-3.74,0-14.37,4-32.21,41.44a8,8,0,0,1-14.44-6.88C61.46,89.59,75.84,74,91.43,74c19.68,0,31.39,24.56,43.79,50.56C144,143,155,166,164.57,166c3.74,0,14.37-4,32.21-41.44a8,8,0,1,1,14.44,6.88Z"/></svg><span>Expression</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/psospotter.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--psospotter" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M221.69,199.77,160,96.92V40h8a8,8,0,0,0,0-16H88a8,8,0,0,0,0,16h8V96.92L34.31,199.77A16,16,0,0,0,48,224H208a16,16,0,0,0,13.72-24.23Zm-90.08-42.91c-15.91-8.05-31.05-12.32-45.22-12.81l24.47-40.8A7.93,7.93,0,0,0,112,99.14V40h32V99.14a7.93,7.93,0,0,0,1.14,4.11L183.36,167C171.4,169.34,154.29,168.34,131.61,156.86Z"/></svg><span>psoSpotter</span><span class="main-nav__badge">beta</span></a>
</div>
</div>
<div class="main-nav__item"><button aria-controls="multi-omics-menu" aria-expanded="false" aria-haspopup="true" class="main-nav__link main-nav__menu-toggle" type="button"><span class="main-nav__label"><svg class="main-nav__icon main-nav__icon--multi-omics" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128 24a9 9 0 0 1 4 1l98 50a6 6 0 0 1 0 11l-98 50a9 9 0 0 1-8 0L26 86a6 6 0 0 1 0-11l98-50a9 9 0 0 1 4-1ZM24 119l11-6 89 45a9 9 0 0 0 8 0l89-45 11 6a6 6 0 0 1 0 11l-100 51a9 9 0 0 1-8 0L24 130a6 6 0 0 1 0-11Zm0 45 11-6 89 45a9 9 0 0 0 8 0l89-45 11 6a6 6 0 0 1 0 11l-100 51a9 9 0 0 1-8 0L24 175a6 6 0 0 1 0-11Z"/></svg><span>Multi-omics</span></span></button><div class="main-nav__dropdown" id="multi-omics-menu" role="menu">
<a class="main-nav__dropdown-link" href="/cross-omics/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--spatial" aria-hidden="true" focusable="false" viewBox='0 0 24 24'><g><circle cx='8' cy='5' r='3'/><circle cx='16' cy='5' r='3'/><circle cx='4' cy='12' r='3'/><circle cx='12' cy='12' r='3'/><circle cx='20' cy='12' r='3'/><circle cx='8' cy='19' r='3'/><circle cx='16' cy='19' r='3'/></g></svg><span>Cross-omics</span></a>
<a class="main-nav__dropdown-link" href="/assays/spatial/" aria-current="location" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--spatial" aria-hidden="true" focusable="false" viewBox='0 0 24 24'><g><circle cx='8' cy='5' r='3'/><circle cx='16' cy='5' r='3'/><circle cx='4' cy='12' r='3'/><circle cx='12' cy='12' r='3'/><circle cx='20' cy='12' r='3'/><circle cx='8' cy='19' r='3'/><circle cx='16' cy='19' r='3'/></g></svg><span>Spatial Transcriptomics</span></a><a class="main-nav__dropdown-link" href="/assays/methylation/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--epigenomics" aria-hidden="true" focusable="false" viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.6' stroke-linecap='round'><path transform='rotate(35 12 12)' d='M6 2C6 12 18 12 18 22M18 2C18 12 6 12 6 22M7 4h10M9 8h6M9 16h6M7 20h10'/></svg><span>DNA Methylation</span></a>
<a class="main-nav__dropdown-link" href="/assays/accessibility/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--epigenomics" aria-hidden="true" focusable="false" viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.6' stroke-linecap='round'><path transform='rotate(35 12 12)' d='M6 2C6 12 18 12 18 22M18 2C18 12 6 12 6 22M7 4h10M9 8h6M9 16h6M7 20h10'/></svg><span>Chromatin Accessibility</span></a>
<a class="main-nav__dropdown-link" href="/assays/chromatin/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--epigenomics" aria-hidden="true" focusable="false" viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.6' stroke-linecap='round'><path transform='rotate(35 12 12)' d='M6 2C6 12 18 12 18 22M18 2C18 12 6 12 6 22M7 4h10M9 8h6M9 16h6M7 20h10'/></svg><span>Histone Modifications</span></a><a class="main-nav__dropdown-link" href="/assays/mirna/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--mirna" aria-hidden="true" focusable="false" viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'><path d='M3 21c4 0 5-2 5-5V11a5.8 5.8 0 1 1 8 0v6c0 2 1 3 4 3M9 12h6M9 16h6'/></svg><span>microRNA</span></a></div></div><a class="main-nav__link" href="/download.jsp"><svg class="main-nav__icon main-nav__icon--download" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40A8,8,0,0,0,168,96H136V32a8,8,0,0,0-16,0V96H88a8,8,0,0,0-5.66,13.66Z"/></svg><span>Download</span></a>
<div class="main-nav__item">
<button aria-controls="help-menu" aria-expanded="false" aria-haspopup="true" class="main-nav__link main-nav__menu-toggle" type="button"><span class="main-nav__label"><svg class="main-nav__icon main-nav__icon--help" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,168a12,12,0,1,1,12-12A12,12,0,0,1,128,192Zm8-48.72V144a8,8,0,0,1-16,0v-8a8,8,0,0,1,8-8c13.23,0,24-9,24-20s-10.77-20-24-20-24,9-24,20v4a8,8,0,0,1-16,0v-4c0-19.85,17.94-36,40-36s40,16.15,40,36C168,125.38,154.24,139.93,136,143.28Z"/></svg><span>Help</span></span></button>
<div aria-label="Help topics" class="main-nav__dropdown main-nav__dropdown--help" id="help-menu" role="menu">
<a class="main-nav__dropdown-link" href="/help?topic=faq" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--faq" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,168a12,12,0,1,1,12-12A12,12,0,0,1,128,192Zm8-48.72V144a8,8,0,0,1-16,0v-8a8,8,0,0,1,8-8c13.23,0,24-9,24-20s-10.77-20-24-20-24,9-24,20v4a8,8,0,0,1-16,0v-4c0-19.85,17.94-36,40-36s40,16.15,40,36C168,125.38,154.24,139.93,136,143.28Z"/></svg><span>FAQ</span></a>
<a class="main-nav__dropdown-link" href="/help?topic=methods" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--methods" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M221.69,199.77,160,96.92V40h8a8,8,0,0,0,0-16H88a8,8,0,0,0,0,16h8V96.92L34.31,199.77A16,16,0,0,0,48,224H208a16,16,0,0,0,13.72-24.23Zm-90.08-42.91c-15.91-8.05-31.05-12.32-45.22-12.81l24.47-40.8A7.93,7.93,0,0,0,112,99.14V40h32V99.14a7.93,7.93,0,0,0,1.14,4.11L183.36,167C171.4,169.34,154.29,168.34,131.61,156.86Z"/></svg><span>Methods</span></a>
<a class="main-nav__dropdown-link" href="/help?topic=markers" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--markers" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M243.31,136,144,36.69A15.86,15.86,0,0,0,132.69,32H40a8,8,0,0,0-8,8v92.69A15.86,15.86,0,0,0,36.69,144L136,243.31a16,16,0,0,0,22.63,0l84.68-84.68a16,16,0,0,0,0-22.63ZM84,96A12,12,0,1,1,96,84,12,12,0,0,1,84,96Z"/></svg><span>Markers</span></a>
<a class="main-nav__dropdown-link" href="/help?topic=pipeline" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--pipeline" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M245.66,85.66l-32,32a8,8,0,0,1-11.32-11.32L220.69,88H208c-38.67,0-46.59,19-56.62,43.08C141.05,155.88,129.33,184,80,184H79a32,32,0,1,1,0-16h1c38.67,0,46.59-19,56.62-43.08C147,100.12,158.67,72,208,72h12.69L202.34,53.66a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,245.66,85.66Z"/></svg><span>Pipeline</span></a>
<a class="main-nav__dropdown-link" href="/help?topic=usage" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--usage" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M232,48H168a32,32,0,0,0-32,32v87.73a8.17,8.17,0,0,1-7.47,8.25,8,8,0,0,1-8.53-8V80A32,32,0,0,0,88,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,23.94,7.9,7.9,0,0,0,5.12,7.55A8,8,0,0,0,136,232a24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM208,168H168.27a8.17,8.17,0,0,1-8.25-7.47,8,8,0,0,1,8-8.53h39.73a8.17,8.17,0,0,1,8.25,7.47A8,8,0,0,1,208,168Zm0-32H168.27a8.17,8.17,0,0,1-8.25-7.47,8,8,0,0,1,8-8.53h39.73a8.17,8.17,0,0,1,8.25,7.47A8,8,0,0,1,208,136Zm0-32H168.27A8.17,8.17,0,0,1,160,96.53,8,8,0,0,1,168,88h39.73A8.17,8.17,0,0,1,216,95.47,8,8,0,0,1,208,104Z"/></svg><span>Usage</span></a>
</div>
</div>
<div class="main-nav__item">
<button aria-controls="about-menu" aria-expanded="false" aria-haspopup="true" class="main-nav__link main-nav__menu-toggle" type="button"><span class="main-nav__label"><svg class="main-nav__icon main-nav__icon--about" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm-4,48a12,12,0,1,1-12,12A12,12,0,0,1,124,72Zm12,112a16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40a8,8,0,0,1,0,16Z"/></svg><span>About</span></span></button>
<div aria-label="About" class="main-nav__dropdown main-nav__dropdown--about" id="about-menu" role="menu">
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/cite.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--cite" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M116,72v88a48.05,48.05,0,0,1-48,48,8,8,0,0,1,0-16,32,32,0,0,0,32-32v-8H40a16,16,0,0,1-16-16V72A16,16,0,0,1,40,56h60A16,16,0,0,1,116,72ZM216,56H156a16,16,0,0,0-16,16v64a16,16,0,0,0,16,16h60v8a32,32,0,0,1-32,32,8,8,0,0,0,0,16,48.05,48.05,0,0,0,48-48V72A16,16,0,0,0,216,56Z"/></svg><span>How to Cite</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/whats-new.jsp" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--news" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M208,144a15.78,15.78,0,0,1-10.42,14.94L146,178l-19,51.62a15.92,15.92,0,0,1-29.88,0L78,178l-51.62-19a15.92,15.92,0,0,1,0-29.88L78,110l19-51.62a15.92,15.92,0,0,1,29.88,0L146,110l51.62,19A15.78,15.78,0,0,1,208,144ZM152,48h16V64a8,8,0,0,0,16,0V48h16a8,8,0,0,0,0-16H184V16a8,8,0,0,0-16,0V32H152a8,8,0,0,0,0,16Zm88,32h-8V72a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0V96h8a8,8,0,0,0,0-16Z"/></svg><span>What’s New</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/feedback" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--feedback" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M216,40H40A16,16,0,0,0,24,56V184a16,16,0,0,0,16,16h60.43l13.68,23.94a16,16,0,0,0,27.78,0L155.57,200H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM160,144H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Zm0-32H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Z"/></svg><span>Feedback</span></a>
<a class="main-nav__dropdown-link" href="https://skin-scsaid.com/" role="menuitem"><svg class="main-nav__dropdown-icon main-nav__dropdown-icon--newsletter" aria-hidden="true" focusable="false" viewBox="0 0 256 256" fill="currentColor"><path d="M224,48H32a8,8,0,0,0-8,8V192a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A8,8,0,0,0,224,48ZM98.71,128,40,181.81V74.19Zm11.84,10.85,12,11.05a8,8,0,0,0,10.82,0l12-11.05,58,53.15H52.53ZM157.29,128,216,74.18V181.82Z"/></svg><span>Subscribe to updates</span></a>
</div>
</div>
</nav>
<div class="header-actions">
<form action="/assays/spatial/" autocomplete="off" class="site-search" method="get" role="search">
<label class="site-search__label" for="site-search-input">Search spatial datasets</label>
<div class="site-search__control">
<svg aria-hidden="true" class="site-search__icon" fill="none" focusable="false" stroke="currentColor" stroke-width="2" viewbox="0 0 24 24">
<circle cx="11" cy="11" r="7"></circle>
<path d="m20 20-4-4"></path>
</svg>
<input aria-describedby="site-search-hint" class="site-search__input" id="site-search-input" name="q" placeholder="Spatial data" maxlength="120" required type="search"/>
<button aria-label="Search spatial datasets" class="site-search__submit" type="submit">
<svg aria-hidden="true" fill="none" focusable="false" stroke="currentColor" stroke-width="2" viewbox="0 0 24 24">
<path d="m9 18 6-6-6-6"></path>
</svg>
</button>
</div>
<span class="site-search__label" id="site-search-hint">Enter a sample or study accession, or a keyword from the catalog.</span>
</form>
<button aria-controls="site-navigation" aria-expanded="false" aria-label="Open navigation menu" class="nav-toggle" type="button">
<span aria-hidden="true" class="nav-toggle__line"></span>
<span aria-hidden="true" class="nav-toggle__line"></span>
<span aria-hidden="true" class="nav-toggle__line"></span>
</button>
</div>
</div>
`;
const buttons = [...h.querySelectorAll('.main-nav__menu-toggle')];
function expand(button) {
  for (const item of buttons) {
    const open = item === button;
    item.setAttribute('aria-expanded', String(open));
    item.parentElement.classList.toggle('main-nav__item--open', open);
  }
}
for (const button of buttons) {
  button.onclick = () => expand(button.parentElement.classList.contains('main-nav__item--open') ? null : button);
}
document.addEventListener('click', event => {
  if (!h.contains(event.target)) expand(null);
});
h.addEventListener('focusout', event => {
  if (!event.relatedTarget || !event.target.closest('.main-nav__item')?.contains(event.relatedTarget)) expand(null);
});
h.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    const active = event.target.closest('.main-nav__item')?.querySelector('button');
    expand(null);
    active?.focus();
  }
});
  const toggle = h.querySelector('.nav-toggle');
  const navigation = h.querySelector('#site-navigation');
  const close = h.querySelector('.nav-drawer__close');
  const search = h.querySelector('.site-search');
  const mobile = matchMedia('(max-width: 1179px)');
  const backdrop = document.createElement('button');
  backdrop.type = 'button';
  backdrop.className = 'nav-backdrop';
  backdrop.tabIndex = -1;
  backdrop.setAttribute('aria-hidden', 'true');
  h.after(backdrop);
  const skip = document.querySelector('.skip-link');
  const main = document.getElementById('main-content');
  skip?.addEventListener('click', () => main?.focus({ preventScroll: true }));
  const background = [skip, main, h.querySelector('.site-logo'), search].filter(Boolean);
  const drawerOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  navigation.inert = mobile.matches;
  if (document.body.dataset.browser === 'spatial') {
    h.querySelector('[aria-controls="multi-omics-menu"]').classList.add('main-nav__link--active');
  }
  search.addEventListener('submit', event => {
    event.preventDefault();
    const query = search.elements.q.value.trim();
    if (query) location.assign(`/assays/spatial/?${new URLSearchParams({q: query})}`);
  });

  function setDrawer(open, restoreFocus = false) {
    h.classList.toggle('site-header--menu-open', open);
    document.body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    navigation.inert = mobile.matches && !open;
    for (const element of background) element.inert = open;
    if (open) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (drawerOpen()) close.focus({ preventScroll: true });
      }));
    } else {
      expand(null);
      if (restoreFocus) toggle.focus({ preventScroll: true });
    }
  }

  toggle.addEventListener('click', () => setDrawer(!drawerOpen(), drawerOpen()));
  close.addEventListener('click', () => setDrawer(false, true));
  backdrop.addEventListener('click', () => setDrawer(false, true));
  document.addEventListener('keydown', event => {
    if (!drawerOpen() || !mobile.matches) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDrawer(false, true);
    } else if (event.key === 'Tab') {
      const controls = [...navigation.querySelectorAll('a[href], button:not(:disabled)')]
        .filter(control => control.getClientRects().length && getComputedStyle(control).visibility === 'visible');
      const boundary = event.shiftKey ? controls[0] : controls.at(-1);
      const destination = event.shiftKey ? controls.at(-1) : controls[0];
      if (!destination || (event.target !== boundary && controls.includes(event.target))) return;
      event.preventDefault();
      destination.focus();
    }
  }, true);
  mobile.addEventListener('change', () => {
    const focus = document.activeElement;
    const inNav = navigation.contains(focus);
    setDrawer(false);
    if (mobile.matches && inNav) toggle.focus({ preventScroll: true });
    else if (!mobile.matches && (focus === toggle || focus === close || (inNav && !focus.getClientRects().length))) {
      navigation.querySelector('a[href]')?.focus({ preventScroll: true });
    }
  });
})();

// Demo section tracking (assets/dataset-scroll.js).
window.trackDatasetSections = function (sidebar, sectionLinks = sidebar.querySelectorAll('nav a')) {
  const links = [...sectionLinks];
  const targets = links.map(link => document.getElementById(link.hash.slice(1)));
  const header = document.querySelector('.site-header');
  let pending = false;
  let pinned = null, lastPosition, lastMargin;
  function measure(node) {
    return [node.getBoundingClientRect().top + scrollY, parseFloat(getComputedStyle(node).scrollMarginTop) || 0];
  }
  function remember(node) {
    pinned = node;
    [lastPosition,lastMargin] = measure(node);
  }
  function pin(node, behavior) {
    remember(node);
    node.scrollIntoView({behavior});
    schedule();
  }
  function layoutChanged() {
    if (getComputedStyle(sidebar).position === 'sticky') {
      document.documentElement.style.setProperty('--dataset-mobile-index',sidebar.offsetHeight + 'px');
    }
    if (pinned) {
      const [position,margin] = measure(pinned);
      if (Math.abs(position-lastPosition) > 1 || margin !== lastMargin) pin(pinned,'instant');
    }
    schedule();
  }
  function release() {
    if (pinned) { pinned = null; schedule(); }
  }
  for (const event of ['wheel','touchstart','pointerdown','keydown'])
    window.addEventListener(event,release,{passive:true});
  function sync() {
    pending = false;
    const mobileNav = getComputedStyle(sidebar).position === 'sticky' ? sidebar.offsetHeight : 0;
    const line = header.offsetHeight + mobileNav + 18;
    const remaining = document.documentElement.scrollHeight - innerHeight - scrollY;
    let current;
    if (remaining <= 1) {
      // Several short sections can share the same final scroll position.
      const top = pinned?.getBoundingClientRect().top;
      current = top >= lastMargin - 2 && top < innerHeight ? pinned : targets.at(-1);
    } else {
      current = targets.filter(node => {
        const {top, bottom} = node.getBoundingClientRect();
        return top <= line || (top - line > remaining && bottom <= innerHeight);
      }).at(-1) || targets[0];
    }
    for (const link of links) {
      const active = link.hash.slice(1) === current.id;
      const changed = active && !link.classList.contains('active');
      link.classList.toggle('active', active);
      if (changed && ((!mobileNav && sidebar.classList.contains('epi-assay-index')) || sidebar.querySelector('.st-module-index'))) {
        const item = link.getBoundingClientRect();
        const bounds = sidebar.getBoundingClientRect();
        if (mobileNav) {
          const strip = link.closest('.st-module-index');
          if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left;
          else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
        } else if (item.bottom > bounds.bottom) sidebar.scrollTop += item.bottom - bounds.bottom + 8;
        else if (item.top < bounds.top) sidebar.scrollTop += item.top - bounds.top - 8;
      }
      if (active) {
        link.setAttribute('aria-current', 'location');
        const nav = link.parentElement;
        if (mobileNav && nav.scrollWidth > nav.clientWidth) {
          if (link.offsetLeft < nav.scrollLeft) nav.scrollLeft = link.offsetLeft;
          else if (link.offsetLeft + link.offsetWidth > nav.scrollLeft + nav.clientWidth)
            nav.scrollLeft = link.offsetLeft + link.offsetWidth - nav.clientWidth;
        }
      } else link.removeAttribute('aria-current');
    }
  }
  function schedule() {
    if (!pending) { pending = true; requestAnimationFrame(sync); }
  }
  document.addEventListener('click', event => {
    const anchor = event.target.closest('a[href^="#"]');
    const target = anchor && targets.find(section => '#' + section.id === anchor.hash);
    if (!target || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== anchor.hash) history.pushState(null, '', anchor.hash);
    pin(target,matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
    const heading = target.querySelector('h1,h2');
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
  });
  window.addEventListener('scroll', schedule, {passive:true});
  window.addEventListener('popstate', () => {
    const target = targets.find(node => '#' + node.id === location.hash);
    if (target) remember(target);
    else pinned = null;
    schedule();
  });
  const observer = new ResizeObserver(layoutChanged);
  for (const node of [sidebar, header, document.getElementById('main-content'), ...targets]) observer.observe(node);
  window.addEventListener('resize',layoutChanged);
  const initial = targets.find(node => '#' + node.id === location.hash);
  if (initial) pin(initial,'instant');
  sync();
};

// Demo sidebar icons (st/assets/details-sidebar.js).
(() => {
const paths = {
browser:'<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M7 12h10"/>',
bars:'<g fill="currentColor" stroke="none"><rect x="2" y="10" width="5" height="11" rx="1.4"/><rect x="9.5" y="3" width="5" height="18" rx="1.4"/><rect x="17" y="7" width="5" height="14" rx="1.4"/></g>',
table:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 10h18M9 3v18"/>',
overview:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v1"/>',
molecular:'<path d="M4 17V9m5 8V5m6 12v-6m5 6V3"/>',
architecture:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
interactions:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M7 5h10M6 7l5 10m7-10-5 10"/>',
regions:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
'cross-study':'<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M6 9h1m10 6h1M10 12h4"/>',
scatter:'<path d="M3 3v18h18"/><circle cx="7" cy="14" r="1"/><circle cx="12" cy="8" r="1"/><circle cx="17" cy="12" r="1"/><circle cx="19" cy="5" r="1"/>',
tree:'<circle cx="12" cy="4" r="2"/><circle cx="4" cy="18" r="2"/><circle cx="12" cy="18" r="2"/><circle cx="20" cy="18" r="2"/><path d="M12 6v10M4 16v-5h16v5"/>',
sub:'<path d="M5 4v8h14m-4-4 4 4-4 4"/>'
};

  const destinations = {
    index:'overview', overview:'overview', genome:'regions', expression:'molecular',
    landscape:'architecture', differential:'molecular', network:'interactions',
    enrichment:'cross-study', integration:'interactions'
  };
  function icon(key) {
    return '<svg class="st-reference-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[key] + '</svg>';
  }
  function styleSidebar(sidebar) {
    if (!sidebar) return;
    sidebar.classList.add('st-reference-sidebar');
    sidebar.querySelectorAll('.details-sidebar__title').forEach((title, index) => {
      if (index === 0) title.textContent = 'Analyses';
      else title.remove();
    });
    for (const link of sidebar.querySelectorAll('.details-nav-item')) {
      if (link.querySelector('svg')) continue;
      const destination = (link.dataset.destination || 'overview').split('/')[0];
      const miIcons = document.body.dataset.omics === 'mirna' ? {network:'tree', enrichment:'scatter'} : {};
      const key = link.dataset.icon || (link.closest('.st-subnav') ? 'sub' : miIcons[destination] || destinations[destination] || 'overview');
      link.insertAdjacentHTML('afterbegin', icon(key));
    }
    for (const button of sidebar.querySelectorAll('.st-nav-toggle')) {
      if (button.querySelector('svg')) continue;
      const label = document.createElement('div');
      label.className = 'st-reference-label';
      for (const node of [...button.childNodes]) if (node.nodeType === 3) label.append(node);
      button.prepend(label);
      const group = button.closest('[data-group]').dataset.group;
      button.insertAdjacentHTML('afterbegin', icon(paths[group] ? group : destinations[group] || 'sub'));
    }
  }
  window.styleAnalysesSidebar = styleSidebar;
  styleSidebar(document.querySelector('.details-sidebar'));
})();

// Demo expanded navigation with live dataset, gene and catalog-return URLs.
(() => {
    const main = document.querySelector('[data-st-shell]');
    const sidebar = main?.querySelector('[data-st-navigation]');
    if (!sidebar) return;

    const base = '/assays/spatial/';
    const page = main.dataset.stShell;
    const groups = {
        molecular: ['Spatial Molecular Patterns', [
            ['deg', 'Differentially Expressed Genes (DEGs)'],
            ['svg-go', 'SVG → GO'],
            ['pathways', 'Spatially Variable Pathways'],
        ]],
        architecture: ['Tissue Architecture', [
            ['domains', 'Spatial Domains'],
            ['niches', 'Niche Discovery'],
            ['cell-distribution', 'Cell-type Distribution'],
        ]],
        interactions: ['Spatial Interactions', [
            ['neighborhood', 'Neighborhood Enrichment'],
            ['cci', 'Spatial CCI'],
            ['gradients', 'Spatial Gradients'],
        ]],
        regions: ['Interactive Region Explorer', [
            ['roi-selection', 'ROI Selection'],
            ['region-comparison', 'Region Comparison'],
        ]],
        'cross-study': ['Cross-study Explorer', [['cross-study-comparison', 'Cross-study Comparison']]],
    };

    const routes = [];
    const sectionLinks = [];
    function link(text, destination, section, className) {
        const anchor = document.createElement('a');
        anchor.textContent = text;
        anchor.className = className;
        routes.push({anchor, destination, section});
        return anchor;
    }

    const back = link('Sample Browser', 'browser', null, 'sample-browser-back');
    const title = document.createElement('p');
    title.className = 'details-sidebar__title';
    title.textContent = 'Analyses';
    const menu = document.createElement('div');
    menu.className = 'st-module-index';
    const overview = document.createElement('nav');
    overview.setAttribute('aria-label', 'Atlas Explorer');
    const overviewLink = link('Sample Overview', 'details', 'sample-overview', 'details-nav-item');
    if (page === 'details') sectionLinks.push(overviewLink);
    overview.append(overviewLink);
    menu.append(overview);

    for (const [key, [name, sections]] of Object.entries(groups)) {
        const group = document.createElement('section');
        group.className = 'st-nav-group';
        group.dataset.group = key;
        const moduleLink = link(name, key, sections[0][0], 'details-nav-item st-module-name');
        moduleLink.dataset.icon = key;
        const nav = document.createElement('nav');
        nav.className = 'st-subnav';
        nav.setAttribute('aria-label', name);
        for (const [section, label] of sections) {
            const anchor = link(label, key, section, 'details-nav-item');
            if (page === key) sectionLinks.push(anchor);
            nav.append(anchor);
        }
        group.append(moduleLink, nav);
        menu.append(group);
    }

    sidebar.classList.add('details-sidebar');
    sidebar.replaceChildren(back, title, menu);
    window.styleAnalysesSidebar(sidebar);
    document.body.classList.add('st-expanded-index');

    let selectedSlide;
    function updateLinks() {
        const url = new URL(location.href);
        const currentDataset = selectedSlide ?? url.searchParams.get('dataset') ?? url.searchParams.get('id');
        const gene = url.searchParams.get('gene');
        const returnValue = url.searchParams.get('return');
        let returnUrl;
        if (returnValue?.startsWith(base + '?')) {
            const candidate = new URL(returnValue, url);
            if (candidate.origin === url.origin && candidate.pathname === base) returnUrl = candidate;
        }
        for (const {anchor, destination, section} of routes) {
            if (destination === page) {
                anchor.href = '#' + section;
                continue;
            }
            if (destination === 'browser') {
                anchor.href = returnUrl ? returnUrl.pathname + returnUrl.search + '#dataset-preview' : base;
                continue;
            }
            const target = new URL(`${base}${destination}.html`, url);
            if (currentDataset) target.searchParams.set('dataset', currentDataset);
            if (gene && destination !== 'details') target.searchParams.set('gene', gene);
            if (returnUrl) target.searchParams.set('return', returnUrl.pathname + returnUrl.search);
            target.hash = section;
            anchor.href = target.href;
        }
    }

    const url = new URL(location.href);
    if (groups[page] && url.searchParams.has('tab')) {
        const tab = url.searchParams.get('tab');
        const section = /^\d+$/.test(tab) ? groups[page][1][Number(tab)]?.[0] : null;
        if (!url.hash && section) url.hash = section;
        url.searchParams.delete('tab');
        history.replaceState(history.state, '', url);
    }
    updateLinks();
    document.addEventListener('multisaid:spatial-slide', event => {
        selectedSlide = event.detail?.sample || undefined;
        updateLinks();
    });
    document.addEventListener('multisaid:spatial-feature', updateLinks);
    window.addEventListener('popstate', () => {
        selectedSlide = undefined;
        updateLinks();
    });

    document.addEventListener('DOMContentLoaded', () => {
        const linked = sectionLinks.filter(anchor => document.getElementById(anchor.hash.slice(1)));
        if (linked.length) window.trackDatasetSections(sidebar, linked);
    }, {once: true});
})();
