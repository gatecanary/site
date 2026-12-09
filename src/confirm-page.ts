export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Page for GET /api/confirm. Only the button (POST) confirms. No script. */
export function confirmPage(id: string, t: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Confirm your signup - GateCanary</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
</head>
<body class="status">
<a class="skip" href="#main">Skip to content</a>

<header class="top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="GateCanary, home">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
        <rect x="0.5" y="0.5" width="21" height="21" rx="6" fill="#14171d" stroke="#252a33"/>
        <path d="M6 11.5l3.2 3.2L16 8" fill="none" stroke="#3ecf8e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      GateCanary
    </a>
    <nav aria-label="Main">
      <ul>
        <li><a href="/#how">How it works</a></li>
        <li><a href="/#beta">Team beta</a></li>
      </ul>
    </nav>
    <a class="btn" href="/#join">Join the beta</a>
  </div>
</header>

<main id="main" class="result">
<h1>Confirm your signup</h1>
<p>One more step: press the button to join the GateCanary beta waitlist.</p>
<p>You will get beta invites, product news and occasional requests for feedback or design partners. Unsubscribe in one click.</p>
<form method="post" action="/api/confirm">
<input type="hidden" name="id" value="${escapeHtml(id)}">
<input type="hidden" name="t" value="${escapeHtml(t)}">
<button type="submit">Confirm my signup</button>
</form>
</main>

<footer class="site-foot">
  <div class="wrap">
    <p class="copy"><strong>GateCanary</strong> · © 2026 GateCanary. All rights reserved.</p>
    <nav aria-label="Footer">
      <ul>
        <li><a href="/about">About us</a></li>
        <li><a href="/contact">Contact us</a></li>
        <li><a href="/privacy">Privacy</a></li>
      </ul>
    </nav>
  </div>
</footer>
</body>
</html>
`;
}
