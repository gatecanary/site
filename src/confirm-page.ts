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
<link rel="icon" href="/favicon-32.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/style.css">
</head>
<body class="status">
<a class="skip" href="#main">Skip to content</a>

<header class="top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="GateCanary, home">
      <img src="/logo-64.png" srcset="/logo-64.png 1x, /logo-128.png 2x" width="32" height="32" alt="">
      GateCanary
    </a>
    <nav class="nav-wide" aria-label="Main">
      <ul>
        <li><a href="/#how">How it works</a></li>
        <li><a href="/#beta">Team beta</a></li>
      </ul>
    </nav>
    <a class="btn" href="/#join">Join the beta</a>
    <details class="nav-menu">
      <summary>Menu</summary>
      <nav aria-label="Menu">
        <ul>
          <li><a href="/#how">How it works</a></li>
          <li><a href="/#beta">Team beta</a></li>
        </ul>
      </nav>
    </details>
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
    <p class="copy">© 2026 GateCanary. All rights reserved.</p>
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
