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
<title>Confirm your signup - gatecanary</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><a class="brand" href="/">gatecanary</a></header>
<main id="main">
<div class="result">
<h1>Confirm your signup</h1>
<p>One more step: press the button to join the gatecanary beta waitlist.</p>
<form method="post" action="/api/confirm">
<input type="hidden" name="id" value="${escapeHtml(id)}">
<input type="hidden" name="t" value="${escapeHtml(t)}">
<button type="submit">Confirm my signup</button>
</form>
</div>
</main>
<footer>
<p><a href="/privacy">Privacy</a> · © gatecanary</p>
</footer>
</body>
</html>
`;
}
