/**
 * Minimal login/register page matching DSH's black/white/blue aesthetic.
 *
 * The page is a single self-contained HTML document:
 * - Black/white text on a light background, blue accent buttons.
 * - Dark mode via prefers-color-scheme (standalone page, no shell tokens).
 * - Uses the DeepSeek Harness favicon (served from `/favicon.svg` by the
 *   existing web frontend).
 * - Detects registration mode via `/api/auth/status`.
 * - Renders the optional slider puzzle: the piece is a plain `<img>` dragged
 *   with pointer events over the background, and the drop offset is reported
 *   with the login attempt. Geometry comes from the server so nothing here
 *   hardcodes a canvas size.
 */

import { CANVAS_HEIGHT, CANVAS_WIDTH } from './slider/challenge.ts'
import type { UiLocale } from './i18n.ts'

export const LOGIN_PAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DeepSeek Harness</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    :root {
      /* Follow the OS/browser light-dark preference; login is a standalone
         document with no access to the DSH shell theme tokens. */
      color-scheme: light dark;
      --dsh-bg: #ffffff;
      --dsh-fg: #111111;
      --dsh-muted: #666666;
      --dsh-border: #e2e2e2;
      --dsh-input-bg: #ffffff;
      --dsh-accent: #4d6bfe;
      --dsh-accent-hover: #3b5bdb;
      --dsh-error: #d4380d;
      --dsh-card-shadow: 0 8px 30px rgba(0, 0, 0, 0.06);
      /* HARNESS badge plate + knocked-out label (always opposite of plate). */
      --dsh-wordmark-plate: #111111;
      --dsw-alias-label-primary-inverted: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --dsh-bg: #111111;
        --dsh-fg: #f0f0f0;
        --dsh-muted: #a0a0a0;
        --dsh-border: #333333;
        --dsh-input-bg: #1a1a1a;
        --dsh-accent: #6b85ff;
        --dsh-accent-hover: #8aa0ff;
        --dsh-error: #ff7875;
        --dsh-card-shadow: 0 8px 30px rgba(0, 0, 0, 0.45);
        --dsh-wordmark-plate: #f0f0f0;
        --dsw-alias-label-primary-inverted: #111111;
      }
      /* favicon.svg is a black whale on a transparent background: on the dark
         card it vanishes, so flip it to white here. Light mode keeps the
         original black mark. */
      .logo {
        filter: invert(1);
      }
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
        "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--dsh-bg);
      color: var(--dsh-fg);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .card {
      width: 360px;
      max-width: calc(100vw - 32px);
      padding: 40px 32px;
      border: 1px solid var(--dsh-border);
      border-radius: 12px;
      box-shadow: var(--dsh-card-shadow);
    }
    .logo {
      width: 48px;
      height: 48px;
      margin: 0 auto 16px;
      display: block;
    }
    h1 {
      font-size: 20px;
      font-weight: 600;
      text-align: center;
      margin-bottom: 8px;
    }
    /* Brand wordmark — verbatim extraction from BrandWordmark.tsx
       (figma 356:14644): deepseek letterforms + HARNESS badge plate
      (whale dropped for the compact login header). */
    .brand-wordmark {
      vertical-align: middle;
    }
    .subtitle {
      font-size: 13px;
      color: var(--dsh-muted);
      text-align: center;
      margin-bottom: 24px;
    }
    .field {
      margin-bottom: 16px;
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 500;
      margin-bottom: 6px;
    }
    input {
      width: 100%;
      height: 40px;
      padding: 0 12px;
      border: 1px solid var(--dsh-border);
      border-radius: 8px;
      font-size: 14px;
      color: var(--dsh-fg);
      background: var(--dsh-input-bg);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    input:focus {
      outline: none;
      border-color: var(--dsh-accent);
      box-shadow: 0 0 0 3px rgba(77, 107, 254, 0.15);
    }
    /* Slider puzzle (opt-in, off by default). The stage is a positioning
       context; both images scale with it, so the widget works at any width. */
    .slider-stage {
      position: relative;
      width: 100%;
      line-height: 0;
      border: 1px solid var(--dsh-border);
      border-radius: 8px;
      overflow: hidden;
    }
    .slider-stage img {
      display: block;
    }
    #slider-bg {
      width: 100%;
      height: auto;
    }
    /* Percentages of the stage, so no script needs to know the display scale
       in order to place it — only to convert a drag distance. */
    #slider-piece {
      position: absolute;
      cursor: grab;
      /* Without this a touch drag scrolls the page instead of moving the piece. */
      touch-action: none;
      filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.45));
    }
    #slider-piece.dragging {
      cursor: grabbing;
    }
    .slider-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 8px;
    }
    /* Overrides the full-width accent button rule above. */
    button.captcha-refresh {
      width: auto;
      height: auto;
      flex: none;
      padding: 4px 12px;
      font-size: 12px;
      font-weight: 500;
      background: transparent;
      color: var(--dsh-muted);
      border: 1px solid var(--dsh-border);
    }
    button.captcha-refresh:hover {
      background: var(--dsh-input-bg);
      color: var(--dsh-fg);
    }
    .challenge-note {
      font-size: 12px;
      color: var(--dsh-muted);
      margin: 0;
      line-height: 1.4;
    }
    .error {
      min-height: 18px;
      font-size: 12px;
      color: var(--dsh-error);
      margin-top: 4px;
      margin-bottom: 8px;
    }
    button {
      width: 100%;
      height: 40px;
      border: none;
      border-radius: 8px;
      background: var(--dsh-accent);
      color: #fff;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover {
      background: var(--dsh-accent-hover);
    }
    button:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    /* Device pairing card: an alternative to password login on another
       device. It lives inside the same card below a divider when the server
       reports an administrator exists. */
    .pairing-divider {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 18px 0 12px;
      font-size: 12px;
      color: var(--dsh-muted);
    }
    .pairing-divider::before,
    .pairing-divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--dsh-border);
    }
    .pairing-card {
      text-align: left;
    }
    .pairing-title {
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 6px;
    }
    .pairing-desc {
      font-size: 12px;
      line-height: 1.55;
      color: var(--dsh-muted);
      margin-bottom: 10px;
    }
    .pairing-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 26px;
      font-weight: 600;
      letter-spacing: 4px;
      text-align: center;
      padding: 10px 0 10px 4px;
      margin: 8px 0 10px;
      border: 1px solid var(--dsh-border);
      border-radius: 8px;
      background: var(--dsh-input-bg);
      user-select: all;
    }
    .pairing-status {
      min-height: 18px;
      font-size: 12px;
      color: var(--dsh-muted);
      text-align: center;
      margin-bottom: 2px;
    }
    .pairing-countdown {
      min-height: 18px;
      font-size: 12px;
      color: var(--dsh-muted);
      text-align: center;
      margin-bottom: 8px;
    }
    .pairing-error {
      min-height: 18px;
      font-size: 12px;
      color: var(--dsh-error);
      margin-bottom: 8px;
    }
    .pairing-actions {
      display: flex;
      gap: 8px;
    }
    .pairing-actions button {
      flex: 1;
    }
    button.pairing-secondary {
      background: transparent;
      color: var(--dsh-fg);
      border: 1px solid var(--dsh-border);
    }
    button.pairing-secondary:hover {
      background: var(--dsh-input-bg);
    }
    .footer {
      margin-top: 20px;
      font-size: 12px;
      color: var(--dsh-muted);
      text-align: center;
    }
  </style>
</head>
<body>
  <form class="card" id="auth-form">
    <img class="logo" src="/favicon.svg" alt="DeepSeek Harness" />
    <h1 id="form-title">
      <svg class="brand-wordmark" width="171" height="17" viewBox="26 4.5 156 15.5" fill="none" aria-hidden="true">
        <path d="M68.416 18.2447H67.0501V16.1272H68.416C69.2619 16.1272 70.1166 15.9163 70.6671 15.3304C71.2181 14.7444 71.426 13.8455 71.426 12.9471C71.426 12.0487 71.2268 11.1498 70.6671 10.5643C70.1083 9.97831 69.2619 9.76744 68.416 9.76744C67.5701 9.76744 66.7154 9.97831 66.1639 10.5643C65.6129 11.1503 65.4049 12.0487 65.4049 12.9471V21.6435H63.009V7.6582H65.4049V8.54883H65.8442C65.8918 8.49393 65.9394 8.44728 65.9875 8.40064C66.5871 7.85353 67.5049 7.6582 68.4072 7.6582C69.8212 7.6582 71.2341 8.00998 72.1607 8.98662C73.0868 9.96325 73.4143 11.4632 73.4143 12.9558C73.4143 14.4485 73.0785 15.9406 72.1607 16.925C71.2424 17.9094 69.8212 18.2457 68.416 18.2457V18.2447Z" fill="currentColor"></path>
        <path d="M31.9551 8.03497H33.3204V10.1525H31.9551C31.1087 10.1525 30.2545 10.3633 29.7035 10.9493C29.1525 11.5353 28.945 12.4342 28.945 13.3326C28.945 14.231 29.1447 15.1294 29.7035 15.7154C30.2623 16.3014 31.1087 16.5122 31.9551 16.5122C32.8015 16.5122 33.6562 16.3014 34.2072 15.7154C34.7582 15.1294 34.9657 14.231 34.9657 13.3326V4.62842H37.3611V18.6219H34.9657V17.7313H34.5264C34.4783 17.7857 34.4307 17.8329 34.3826 17.8795C33.7835 18.4261 32.8652 18.6219 31.9629 18.6219C30.5494 18.6219 29.136 18.2707 28.2099 17.294C27.2838 16.3174 26.9563 14.817 26.9563 13.3248C26.9563 11.8327 27.2916 10.34 28.2099 9.35561C29.136 8.37898 30.5494 8.03497 31.9551 8.03497Z" fill="currentColor"></path>
        <path d="M49.3786 13.1431V13.9948H42.9984V12.2996H47.2305C47.1348 11.6825 46.9113 11.1043 46.5119 10.682C45.9371 10.0727 45.0503 9.85409 44.1723 9.85409C43.2943 9.85409 42.4076 10.0727 41.8328 10.682C41.258 11.2913 41.05 12.2213 41.05 13.1435C41.05 14.0658 41.2575 15.003 41.8328 15.6046C42.4076 16.2061 43.2939 16.433 44.1723 16.433C45.0508 16.433 45.9371 16.2143 46.5119 15.6046C46.5916 15.5186 46.6635 15.4248 46.7354 15.331H49.0992C48.8918 16.0657 48.5643 16.7299 48.0691 17.2454C47.111 18.2531 45.6339 18.6205 44.1723 18.6205C42.7108 18.6205 41.2337 18.2609 40.2755 17.2454C39.3174 16.2299 38.9661 14.6828 38.9661 13.1435C38.9661 11.6043 39.3096 10.0494 40.2755 9.04168C41.242 8.03396 42.7108 7.66663 44.1723 7.66663C45.6339 7.66663 47.111 8.02618 48.0691 9.04168C49.0351 10.0572 49.3786 11.6043 49.3786 13.1435V13.1431Z" fill="currentColor"></path>
        <path d="M61.4045 13.1431V13.9948H55.0243V12.2996H59.2564C59.1602 11.6825 58.9372 11.1043 58.5378 10.682C57.963 10.0727 57.0762 9.85409 56.1982 9.85409C55.3202 9.85409 54.4335 10.0727 53.8587 10.682C53.2839 11.2913 53.0759 12.2213 53.0759 13.1435C53.0759 14.0658 53.2834 15.003 53.8587 15.6046C54.4335 16.2061 55.3202 16.433 56.1982 16.433C57.0762 16.433 57.963 16.2143 58.5378 15.6046C58.6179 15.5186 58.6894 15.4248 58.7608 15.331H61.1251C60.9171 16.0657 60.5897 16.7299 60.0945 17.2454C59.1364 18.2531 57.6593 18.6205 56.1982 18.6205C54.7372 18.6205 53.2596 18.2609 52.3014 17.2454C51.3432 16.2299 50.9919 14.6828 50.9919 13.1435C50.9919 11.6043 51.3355 10.0494 52.3014 9.04168C53.2678 8.03396 54.7367 7.66663 56.1982 7.66663C57.6598 7.66663 59.1364 8.02618 60.0945 9.04168C61.061 10.0572 61.4045 11.6043 61.4045 13.1435V13.1431Z" fill="currentColor"></path>
        <path d="M80.242 18.6214C81.7035 18.6214 83.1801 18.4105 84.1383 17.809C85.0965 17.2075 85.4482 16.2931 85.4482 15.3869C85.4482 14.4807 85.1042 13.5585 84.1383 12.9647C83.1801 12.371 81.703 12.1518 80.242 12.1518C79.6186 12.1518 79.0438 12.0658 78.6366 11.8394C78.2294 11.6047 78.0778 11.2534 78.0778 10.9017C78.0778 10.5499 78.2216 10.1908 78.6366 9.9639C79.0438 9.72921 79.6749 9.65147 80.2973 9.65147C80.9198 9.65147 81.5509 9.73747 81.9591 9.9639C82.3663 10.1986 82.5179 10.5499 82.5179 10.9017H84.9531C84.9531 9.99499 84.6421 9.07327 83.7719 8.47951C82.9017 7.88576 81.5679 7.66663 80.2424 7.66663C78.9169 7.66663 77.5837 7.8775 76.713 8.47951C75.8427 9.08104 75.5308 9.99499 75.5308 10.9017C75.5308 11.8083 75.8423 12.73 76.713 13.3238C77.5832 13.9176 78.9165 14.1367 80.2424 14.1367C80.929 14.1367 81.688 14.2227 82.1428 14.4491C82.5985 14.676 82.7579 15.0351 82.7579 15.3869C82.7579 15.7387 82.5985 16.0977 82.1428 16.3246C81.688 16.5511 80.9931 16.6371 80.3066 16.6371C79.62 16.6371 78.9169 16.5511 78.4694 16.3246C78.0224 16.0982 77.8543 15.7387 77.8543 15.3869H75.0435C75.0435 16.2935 75.3865 17.2153 76.3534 17.809C77.3194 18.4028 78.7809 18.6214 80.2424 18.6214H80.242Z" fill="currentColor"></path>
        <path d="M97.4733 13.1431V13.9948H91.0932V12.2996H95.3252C95.23 11.6825 95.006 11.1043 94.6071 10.682C94.0313 10.0727 93.1456 9.85409 92.2666 9.85409C91.3876 9.85409 90.5018 10.0727 89.927 10.682C89.3522 11.2913 89.1452 12.2213 89.1452 13.1435C89.1452 14.0658 89.3522 15.003 89.927 15.6046C90.5018 16.2061 91.3886 16.433 92.2666 16.433C93.1446 16.433 94.0313 16.2143 94.6071 15.6046C94.6863 15.5186 94.7587 15.4248 94.8301 15.331H97.1935C96.9855 16.0657 96.6585 16.7299 96.1639 17.2454C95.2057 18.2531 93.7281 18.6205 92.2666 18.6205C90.805 18.6205 89.3284 18.2609 88.3703 17.2454C87.4121 16.2299 87.0613 14.6828 87.0613 13.1435C87.0613 11.6043 87.4043 10.0494 88.3703 9.04168C89.3367 8.03396 90.806 7.66663 92.2666 7.66663C93.7272 7.66663 95.2057 8.02618 96.1639 9.04168C97.1298 10.0572 97.4729 11.6043 97.4729 13.1435L97.4733 13.1431Z" fill="currentColor"></path>
        <path d="M109.499 13.1431V13.9948H103.119V12.2996H107.351C107.256 11.6825 107.032 11.1043 106.632 10.682C106.057 10.0727 105.172 9.85409 104.293 9.85409C103.414 9.85409 102.528 10.0727 101.953 10.682C101.378 11.2913 101.17 12.2213 101.17 13.1435C101.17 14.0658 101.378 15.003 101.953 15.6046C102.528 16.2061 103.415 16.433 104.293 16.433C105.171 16.433 106.057 16.2143 106.632 15.6046C106.712 15.5186 106.784 15.4248 106.856 15.331H109.22C109.012 16.0657 108.685 16.7299 108.19 17.2454C107.231 18.2531 105.754 18.6205 104.293 18.6205C102.831 18.6205 101.355 18.2609 100.396 17.2454C99.4382 16.2299 99.0864 14.6828 99.0864 13.1435C99.0864 11.6043 99.4295 10.0494 100.396 9.04168C101.362 8.03396 102.832 7.66663 104.293 7.66663C105.754 7.66663 107.231 8.02618 108.19 9.04168C109.156 10.0572 109.499 11.6043 109.499 13.1435V13.1431Z" fill="currentColor"></path>
        <path d="M113.5 4.62817H111.104V18.6217H113.5V4.62817Z" fill="currentColor"></path>
        <path d="M117.589 12.8154L121.517 18.6208H118.554L114.625 12.8154L118.554 8.15088H121.517L117.589 12.8154Z" fill="currentColor"></path>
        <rect x="129.348" y="5.5" width="52" height="14" rx="2" fill="var(--dsh-wordmark-plate)"></rect>
        <g clip-path="url(#dsh-wordmark-badge-clip)">
          <path d="M132.848 8.93205H134.08V16.137H132.848V8.93205ZM136.5 8.93205H137.732V16.137H136.5V8.93205ZM133.365 13.024V11.99H137.193V13.024H133.365Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M140.397 14.432L140.672 13.453H143.202L143.532 14.432H140.397ZM140.287 16.137H139.055L141.277 8.93205H142.201L142.146 9.74605L140.947 13.915H140.969L140.287 16.137ZM145.039 16.137H143.741L143.07 13.948L143.081 13.937L141.871 9.74605L141.926 8.93205H142.817L145.039 16.137Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M146.846 8.93205H149.068C149.852 8.93205 150.443 9.11538 150.839 9.48205C151.235 9.84138 151.433 10.3327 151.433 10.956C151.433 11.22 151.396 11.4657 151.323 11.693C151.249 11.9204 151.125 12.1257 150.949 12.309C150.773 12.4924 150.531 12.65 150.223 12.782C149.922 12.9067 149.541 13.0057 149.079 13.079V13.321H146.846V12.639L148.023 12.485C148.631 12.4044 149.09 12.298 149.398 12.166C149.706 12.034 149.915 11.8764 150.025 11.693C150.135 11.5024 150.19 11.2934 150.19 11.066C150.19 10.6994 150.083 10.417 149.871 10.219C149.658 10.021 149.324 9.92205 148.87 9.92205H146.846V8.93205ZM146.395 8.93205H147.627V16.137H146.395V8.93205ZM151.917 16.093V16.137H150.366L149.024 14.322C148.87 14.1094 148.73 13.9407 148.606 13.816C148.481 13.684 148.345 13.5887 148.199 13.53C148.052 13.464 147.872 13.42 147.66 13.398C147.447 13.3687 147.176 13.3504 146.846 13.343V13.145H149.079C149.233 13.211 149.368 13.2844 149.486 13.365C149.61 13.4457 149.735 13.5447 149.86 13.662C149.992 13.7794 150.138 13.937 150.3 14.135L151.917 16.093Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M153.58 9.57005L153.591 8.93205H154.46L157.584 15.51V16.137H156.704L153.58 9.57005ZM158.024 16.137H156.968L156.88 8.93205H158.024V16.137ZM154.24 16.137H153.096V8.93205H154.152L154.24 16.137Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M159.963 8.93205H161.206V16.137H159.963V8.93205ZM160.095 9.96605V8.93205H164.858V9.96605H160.095ZM160.095 16.137V15.103H164.902V16.137H160.095ZM160.095 13.013V11.99H164.374V13.013H160.095Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M169.052 15.257C169.543 15.257 169.895 15.1654 170.108 14.982C170.328 14.7987 170.438 14.5457 170.438 14.223C170.438 14.047 170.405 13.8967 170.339 13.772C170.273 13.6474 170.152 13.5337 169.976 13.431C169.807 13.321 169.558 13.2147 169.228 13.112L168.491 12.881C167.846 12.6757 167.38 12.4044 167.094 12.067C166.808 11.7297 166.665 11.3007 166.665 10.78C166.665 10.428 166.76 10.1017 166.951 9.80105C167.142 9.50038 167.428 9.25838 167.809 9.07505C168.19 8.89172 168.663 8.80005 169.228 8.80005C169.631 8.80005 169.998 8.82938 170.328 8.88805C170.665 8.93938 171.039 9.01638 171.45 9.11905L171.274 10.175C170.834 10.0504 170.442 9.96238 170.097 9.91105C169.76 9.85238 169.463 9.82305 169.206 9.82305C168.737 9.82305 168.403 9.90738 168.205 10.076C168.007 10.2374 167.908 10.439 167.908 10.681C167.908 10.857 167.941 11.0147 168.007 11.154C168.073 11.286 168.19 11.407 168.359 11.517C168.535 11.627 168.784 11.7334 169.107 11.836L169.866 12.078C170.526 12.276 170.995 12.5327 171.274 12.848C171.553 13.156 171.692 13.585 171.692 14.135C171.692 14.5604 171.589 14.9344 171.384 15.257C171.179 15.5797 170.878 15.8327 170.482 16.016C170.093 16.1994 169.609 16.291 169.03 16.291C168.627 16.291 168.212 16.247 167.787 16.159C167.362 16.071 166.9 15.9427 166.401 15.774L166.665 14.718C167.156 14.894 167.6 15.0297 167.996 15.125C168.399 15.213 168.751 15.257 169.052 15.257Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
          <path d="M175.809 15.257C176.3 15.257 176.652 15.1654 176.865 14.982C177.085 14.7987 177.195 14.5457 177.195 14.223C177.195 14.047 177.162 13.8967 177.096 13.772C177.03 13.6474 176.909 13.5337 176.733 13.431C176.564 13.321 176.315 13.2147 175.985 13.112L175.248 12.881C174.603 12.6757 174.137 12.4044 173.851 12.067C173.565 11.7297 173.422 11.3007 173.422 10.78C173.422 10.428 173.517 10.1017 173.708 9.80105C173.899 9.50038 174.185 9.25838 174.566 9.07505C174.947 8.89172 175.42 8.80005 175.985 8.80005C176.388 8.80005 176.755 8.82938 177.085 8.88805C177.422 8.93938 177.796 9.01638 178.207 9.11905L178.031 10.175C177.591 10.0504 177.199 9.96238 176.854 9.91105C176.517 9.85238 176.22 9.82305 175.963 9.82305C175.494 9.82305 175.16 9.90738 174.962 10.076C174.764 10.2374 174.665 10.439 174.665 10.681C174.665 10.857 174.698 11.0147 174.764 11.154C174.83 11.286 174.947 11.407 175.116 11.517C175.292 11.627 175.541 11.7334 175.864 11.836L176.623 12.078C177.283 12.276 177.752 12.5327 178.031 12.848C178.31 13.156 178.449 13.585 178.449 14.135C178.449 14.5604 178.346 14.9344 178.141 15.257C177.936 15.5797 177.635 15.8327 177.239 16.016C176.85 16.1994 176.366 16.291 175.787 16.291C175.384 16.291 174.969 16.247 174.544 16.159C174.119 16.071 173.657 15.9427 173.158 15.774L173.422 14.718C173.913 14.894 174.357 15.0297 174.753 15.125C175.156 15.213 175.508 15.257 175.809 15.257Z" fill="var(--dsw-alias-label-primary-inverted)"></path>
        </g>
        <defs>
          <clipPath id="dsh-wordmark-badge-clip">
            <rect width="46" height="14" fill="white" transform="translate(132.348 5.5)"></rect>
          </clipPath>
        </defs>
      </svg>
    </h1>
    <p class="subtitle" id="form-subtitle">Sign in to continue</p>
    <div class="field">
      <label for="username" id="username-label">Username</label>
      <input id="username" name="username" autocomplete="username" required />
    </div>
    <div class="field">
      <label for="password" id="password-label">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
    </div>
    <div id="register-fields" style="display:none">
      <div class="field">
        <label for="password-confirm" id="password-confirm-label">Confirm password</label>
        <input id="password-confirm" type="password" autocomplete="new-password" />
      </div>
    </div>
    <!-- Shown only when /api/auth/challenge reports the switch on *and* the
         page is in login mode: registration is never gated. -->
    <div class="field" id="challenge-field" style="display:none">
      <label for="slider-piece" id="challenge-label">Puzzle verification</label>
      <div class="slider-stage" id="slider-stage">
        <img id="slider-bg" alt="Puzzle background with a cutout matching the puzzle piece shape and a decoy cutout" />
        <img id="slider-piece" alt="Drag this puzzle piece onto the matching cutout" />
      </div>
      <div class="slider-actions">
        <p class="challenge-note" id="challenge-note">Drag the puzzle piece onto the matching cutout</p>
        <button type="button" class="captcha-refresh" id="captcha-refresh">Refresh</button>
      </div>
    </div>
    <div class="error" id="error"></div>
    <button type="submit" id="submit-btn">Sign in</button>
    <p class="footer">DeepSeek Harness</p>
    <div class="pairing-divider" id="pairing-divider" style="display:none"><span id="pairing-or">or</span></div>
    <section class="pairing-card" id="pairing-card" style="display:none" aria-labelledby="pairing-title">
      <h2 class="pairing-title" id="pairing-title">Device pairing</h2>
      <p class="pairing-desc" id="pairing-desc">
        Open Settings &rarr; Remote &amp; Auth &rarr; Remote access on a signed-in device, verify the code below, and approve it.
      </p>
      <div class="pairing-code" id="pairing-code" style="display:none"></div>
      <p class="pairing-status" id="pairing-status" role="status" aria-live="polite"></p>
      <p class="pairing-countdown" id="pairing-countdown" role="timer" aria-live="off"></p>
      <p class="pairing-error" id="pairing-error" role="alert"></p>
      <div class="pairing-actions">
        <button type="button" id="pairing-request">Request device pairing</button>
        <button type="button" class="pairing-secondary" id="pairing-cancel" style="display:none">Cancel request</button>
      </div>
    </section>
  </form>

  <script>
    (function () {
      var LOCALE_DICTS = {
        en: {
          htmlLang: 'en',
          subtitleLogin: 'Sign in to continue',
          subtitleRegister: 'Set up an administrator account',
          subtitleInvite: 'Signing in with a one-time invitation…',
          submitLogin: 'Sign in',
          submitRegister: 'Create account',
          usernameLabel: 'Username',
          passwordLabel: 'Password',
          passwordConfirmLabel: 'Confirm password',
          challengeLabel: 'Puzzle verification',
          challengeBgAlt: 'Puzzle background with a cutout matching the puzzle piece shape and a decoy cutout',
          challengePieceAlt: 'Drag this puzzle piece onto the matching cutout',
          challengeNote: 'Drag the puzzle piece onto the matching cutout',
          challengeRefresh: 'Refresh',
          pairingOr: 'or',
          pairingTitle: 'Device pairing',
          pairingDesc: 'Open Settings → Remote & Auth → Remote access on a signed-in device, verify the code below, and approve it.',
          pairingRequest: 'Request device pairing',
          pairingRetryRequest: 'Retry request',
          pairingReapply: 'Request again',
          pairingCancel: 'Cancel request',
          pairingRetryStatus: 'Retry check',
          pairingStatusSubmitting: 'Submitting pairing request…',
          pairingStatusPending: 'Waiting for administrator approval',
          pairingStatusPollError: 'Unable to check pairing status right now',
          pairingStatusDone: 'Approved, entering…',
          pairingStatusDenied: 'Pairing request was denied.',
          pairingStatusCancelled: 'Pairing request cancelled.',
          pairingStatusExpired: 'Pairing request expired. Please try again.',
          pairingRemaining: '{seconds}s remaining',
          pairingErrTransient: 'Network issue, retrying status check…',
          pairingErrPollFailed: 'Failed to check pairing status. Please click Retry.',
          pairingErrStatusUnknown: 'Unable to verify pairing status. Please request again.',
          pairingErrNoCrypto: 'This browser cannot generate secure pairing credentials. Please sign in with a password.',
          pairingErrRateLimited: 'Too many pairing requests right now. Please try again later.',
          pairingErrNoAdmin: 'No administrator account exists yet. Pairing is unavailable.',
          pairingErrInvalid: 'Invalid pairing request. Please try again.',
          pairingErrUncertain: 'Could not confirm the request outcome. Please retry.',
          pairingErrCancelUncertain: 'Could not confirm cancellation. Checking status…',
          errStatusFailed: 'Unable to reach the authentication service. Please refresh and try again.',
          errInviteInvalid: 'This one-time login link is invalid or expired. Please generate a new one.',
          errInviteUncertain: 'Could not confirm the invitation result. Please refresh to check whether you are signed in.',
          errMissingCredentials: 'Please enter a username and password.',
          errPasswordMismatch: 'The two passwords do not match.',
          errDragPuzzle: 'Please drag the puzzle piece onto the cutout first.',
          errLoginFailed: 'Sign-in failed. Please try again.'
        },
        zh: {
          htmlLang: 'zh-CN',
          subtitleLogin: '请登录以继续',
          subtitleRegister: '请设置管理员账号密码',
          subtitleInvite: '正在通过一次性邀请登录…',
          submitLogin: '登录',
          submitRegister: '注册',
          usernameLabel: '用户名',
          passwordLabel: '密码',
          passwordConfirmLabel: '确认密码',
          challengeLabel: '拼图验证',
          challengeBgAlt: '拼图背景，图中有一个和拼图块形状相同的缺口，另一个是干扰项',
          challengePieceAlt: '拖动这块拼图到缺口处',
          challengeNote: '拖动拼图块，对准图中和它形状相同的缺口',
          challengeRefresh: '换一张',
          pairingOr: '或',
          pairingTitle: '设备配对',
          pairingDesc: '在已登录的设备上打开「设置 → 远程&认证 → 远程访问」，核对并批准此处的配对码。',
          pairingRequest: '申请设备配对',
          pairingRetryRequest: '重试申请',
          pairingReapply: '重新申请',
          pairingCancel: '取消申请',
          pairingRetryStatus: '重试查询',
          pairingStatusSubmitting: '正在提交配对申请…',
          pairingStatusPending: '等待管理员批准',
          pairingStatusPollError: '暂时无法查询配对状态',
          pairingStatusDone: '已批准，正在进入…',
          pairingStatusDenied: '配对申请已被拒绝。',
          pairingStatusCancelled: '已取消配对申请。',
          pairingStatusExpired: '配对申请已过期，请重新申请。',
          pairingRemaining: '剩余 {seconds} 秒',
          pairingErrTransient: '网络不稳定，正在重试查询…',
          pairingErrPollFailed: '查询配对状态失败，请点击重试。',
          pairingErrStatusUnknown: '配对状态无法确认，请重新申请。',
          pairingErrNoCrypto: '当前浏览器无法生成安全的配对凭据，请改用密码登录。',
          pairingErrRateLimited: '当前配对申请较多，请稍后再试。',
          pairingErrNoAdmin: '尚未设置管理员账号，无法申请配对。',
          pairingErrInvalid: '配对申请无效，请重新申请。',
          pairingErrUncertain: '申请结果不确定，请重试。',
          pairingErrCancelUncertain: '取消结果不确定，正在确认…',
          errStatusFailed: '无法连接认证服务，请刷新重试',
          errInviteInvalid: '一次性登录邀请无效或已过期，请重新生成。',
          errInviteUncertain: '兑换结果不确定，请刷新页面确认是否已登录。',
          errMissingCredentials: '请输入用户名和密码',
          errPasswordMismatch: '两次输入的密码不一致',
          errDragPuzzle: '请先拖动拼图块，把它对准缺口',
          errLoginFailed: '登录失败，请重试'
        }
      }
      var uiLocale = ''
      try {
        var candidates = []
        if (navigator.language) candidates.push(navigator.language)
        if (navigator.languages && navigator.languages.length) {
          for (var li = 0; li < navigator.languages.length; li++) candidates.push(navigator.languages[li])
        }
        for (var ci = 0; ci < candidates.length; ci++) {
          var tag = String(candidates[ci] || '').toLowerCase()
          if (tag.indexOf('zh') === 0) { uiLocale = 'zh'; break }
          if (tag.indexOf('en') === 0) { uiLocale = 'en'; break }
        }
      } catch (error) {
        uiLocale = ''
      }
      if (!uiLocale) {
        var serverLang = ''
        try {
          serverLang = (document.documentElement.lang || '').toLowerCase()
        } catch (error) {
          serverLang = ''
        }
        uiLocale = serverLang.indexOf('zh') === 0 ? 'zh' : 'en'
      }
      var copy = LOCALE_DICTS[uiLocale]
      try {
        document.documentElement.lang = copy.htmlLang
      } catch (error) {
        // Ignore if documentElement is unavailable.
      }
      function formatRemaining(seconds) {
        return copy.pairingRemaining.replace('{seconds}', String(seconds))
      }
      function setText(id, value) {
        var el = document.getElementById(id)
        if (el) el.textContent = value
      }
      setText('form-subtitle', copy.subtitleLogin)
      setText('username-label', copy.usernameLabel)
      setText('password-label', copy.passwordLabel)
      setText('password-confirm-label', copy.passwordConfirmLabel)
      setText('challenge-label', copy.challengeLabel)
      setText('challenge-note', copy.challengeNote)
      setText('captcha-refresh', copy.challengeRefresh)
      setText('submit-btn', copy.submitLogin)
      setText('pairing-or', copy.pairingOr)
      setText('pairing-title', copy.pairingTitle)
      setText('pairing-desc', copy.pairingDesc)
      setText('pairing-request', copy.pairingRequest)
      setText('pairing-cancel', copy.pairingCancel)
      var bgElInit = document.getElementById('slider-bg')
      var pieceElInit = document.getElementById('slider-piece')
      if (bgElInit) bgElInit.alt = copy.challengeBgAlt
      if (pieceElInit) pieceElInit.alt = copy.challengePieceAlt

      var form = document.getElementById('auth-form')
      var username = document.getElementById('username')
      var password = document.getElementById('password')
      var passwordConfirm = document.getElementById('password-confirm')
      var registerFields = document.getElementById('register-fields')
      var subtitle = document.getElementById('form-subtitle')
      var submitBtn = document.getElementById('submit-btn')
      var errorEl = document.getElementById('error')
      var challengeField = document.getElementById('challenge-field')
      var challengeNote = document.getElementById('challenge-note')
      var sliderStage = document.getElementById('slider-stage')
      var sliderBg = document.getElementById('slider-bg')
      var sliderPiece = document.getElementById('slider-piece')
      var captchaRefresh = document.getElementById('captcha-refresh')
      var mode = 'login'
      // A one-time login link carries its secret in the fragment so it never
      // reaches the server through the request line or a Referer. Keep it in
      // the address bar until the status check has answered (a failed check
      // can then be retried by refreshing); the final outcome decides when to
      // strip it.
      var inviteToken = ''
      try {
        var inviteHash = window.location.hash || ''
        if (inviteHash.indexOf('#invite=') === 0) inviteToken = decodeURIComponent(inviteHash.slice(8))
      } catch (error) {
        inviteToken = ''
      }
      // A new invitation can reach the same tab as a hash-only navigation
      // (for example after an expired link). Reload so this script runs with
      // the new fragment; clearInviteHash() uses replaceState, which does not
      // trigger this event.
      window.addEventListener('hashchange', function () {
        if ((window.location.hash || '').indexOf('#invite=') === 0) window.location.reload()
      })
      function clearInviteHash() {
        if (window.history && window.history.replaceState) {
          try {
            window.history.replaceState(null, '', window.location.pathname + window.location.search)
          } catch (error) {
            // Clearing is cosmetic; never let it discard a token that might
            // still be redeemed by this page.
          }
        }
      }
      // ── Device pairing ────────────────────────────────────────────────────
      // An unauthenticated browser can request pairing instead of typing a
      // password. The id and private secret are generated here and never
      // leave the page except in same-origin JSON POST bodies; the server only
      // retains a digest of the secret and shows the administrator an 8-char
      // display code plus this connection's source IP. Pairing is available
      // only after /api/auth/status confirms an administrator exists.
      var pairingCard = document.getElementById('pairing-card')
      var pairingDivider = document.getElementById('pairing-divider')
      var pairingCodeEl = document.getElementById('pairing-code')
      var pairingStatusEl = document.getElementById('pairing-status')
      var pairingCountdownEl = document.getElementById('pairing-countdown')
      var pairingErrorEl = document.getElementById('pairing-error')
      var pairingRequestBtn = document.getElementById('pairing-request')
      var pairingCancelBtn = document.getElementById('pairing-cancel')
      var PAIRING_HTTP_TIMEOUT_MS = 10000
      var pairingState = {
        id: '',
        secret: '',
        code: '',
        expiresAt: 0,
        pollIntervalMs: 2000,
        phase: 'idle',
        timer: null,
        inFlight: false,
        cancelInFlight: false,
        retryCount: 0,
        expiryChecked: false,
        errorText: '',
        epoch: 0,
        activeRequest: null
      }
      function pairingRandomBytes(length) {
        var bytes = new Uint8Array(length)
        window.crypto.getRandomValues(bytes)
        return bytes
      }
      function pairingBase64Url(bytes) {
        var binary = ''
        for (var index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
        return window.btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '')
      }
      function pairingNewId() {
        // randomUUID needs a secure context; plain-HTTP LAN deployments fall
        // back to a v4 UUID built from random bytes, which are available in
        // every context.
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          try { return window.crypto.randomUUID() } catch (error) { /* fall through */ }
        }
        var bytes = pairingRandomBytes(16)
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        var hex = ''
        for (var index = 0; index < 16; index += 1) hex += (bytes[index] + 256).toString(16).slice(1)
        return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
      }
      function pairingNewCredential() {
        return { id: pairingNewId(), secret: pairingBase64Url(pairingRandomBytes(32)) }
      }
      function pairingFormatCode(code) {
        return code.length === 8 ? code.slice(0, 4) + ' ' + code.slice(4) : code
      }
      function pairingRemainingSeconds() {
        return Math.max(0, Math.ceil((pairingState.expiresAt - Date.now()) / 1000))
      }
      function pairingResetCredential() {
        pairingState.id = ''
        pairingState.secret = ''
        pairingState.code = ''
        pairingState.expiresAt = 0
      }
      function pairingClearTimer() {
        if (pairingState.timer !== null) {
          window.clearTimeout(pairingState.timer)
          pairingState.timer = null
        }
      }
      function pairingAbortActive() {
        var request = pairingState.activeRequest
        pairingState.activeRequest = null
        if (request !== null && request.controller !== null) {
          try { request.controller.abort() } catch (error) { /* already settled */ }
        }
      }
      function pairingPost(path, payload) {
        var request = { controller: null, timer: null }
        if (typeof window.AbortController === 'function') {
          request.controller = new window.AbortController()
          request.timer = window.setTimeout(function () {
            try { request.controller.abort() } catch (error) { /* already settled */ }
          }, PAIRING_HTTP_TIMEOUT_MS)
        }
        pairingState.activeRequest = request
        var options = {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-dsh-locale': uiLocale },
          body: JSON.stringify(payload)
        }
        if (request.controller !== null) options.signal = request.controller.signal
        return fetch(path, options)
          .then(function (res) {
            return res.json().catch(function () { return {} }).then(function (data) {
              return { status: res.status, data: data }
            })
          })
          .finally(function () {
            if (request.timer !== null) window.clearTimeout(request.timer)
            if (pairingState.activeRequest === request) pairingState.activeRequest = null
          })
      }
      function pairingSchedule(delay) {
        pairingClearTimer()
        pairingState.timer = window.setTimeout(function () {
          pairingState.timer = null
          pairingPoll()
        }, Math.max(0, delay))
      }
      function pairingRender() {
        var state = pairingState
        var showCode = (state.phase === 'pending' || state.phase === 'poll-error') && state.code !== ''
        pairingCodeEl.style.display = showCode ? 'block' : 'none'
        pairingCodeEl.textContent = showCode ? pairingFormatCode(state.code) : ''
        pairingCountdownEl.textContent = ''
        pairingErrorEl.textContent = state.errorText || ''
        pairingRequestBtn.disabled = state.inFlight || state.cancelInFlight
        pairingCancelBtn.disabled = state.cancelInFlight
        pairingRequestBtn.style.display = 'none'
        pairingCancelBtn.style.display = 'none'
        if (state.phase === 'requesting') {
          pairingStatusEl.textContent = copy.pairingStatusSubmitting
          pairingCancelBtn.style.display = ''
          pairingCancelBtn.textContent = copy.pairingCancel
          return
        }
        if (state.phase === 'pending') {
          pairingStatusEl.textContent = copy.pairingStatusPending
          pairingCountdownEl.textContent = formatRemaining(pairingRemainingSeconds())
          pairingCancelBtn.style.display = ''
          pairingCancelBtn.textContent = copy.pairingCancel
          return
        }
        if (state.phase === 'poll-error') {
          pairingStatusEl.textContent = copy.pairingStatusPollError
          pairingCountdownEl.textContent = formatRemaining(pairingRemainingSeconds())
          pairingRequestBtn.style.display = ''
          pairingRequestBtn.textContent = copy.pairingRetryStatus
          pairingCancelBtn.style.display = ''
          pairingCancelBtn.textContent = copy.pairingCancel
          return
        }
        if (state.phase === 'done') {
          pairingStatusEl.textContent = copy.pairingStatusDone
          return
        }
        pairingRequestBtn.style.display = ''
        if (state.phase === 'denied') {
          pairingStatusEl.textContent = copy.pairingStatusDenied
          pairingRequestBtn.textContent = copy.pairingReapply
        } else if (state.phase === 'cancelled') {
          pairingStatusEl.textContent = copy.pairingStatusCancelled
          pairingRequestBtn.textContent = copy.pairingRequest
        } else if (state.phase === 'expired') {
          pairingStatusEl.textContent = copy.pairingStatusExpired
          pairingRequestBtn.textContent = copy.pairingReapply
        } else if (state.phase === 'error') {
          pairingStatusEl.textContent = ''
          pairingRequestBtn.textContent = state.id !== '' ? copy.pairingRetryRequest : copy.pairingRequest
          if (state.id !== '') {
            pairingCancelBtn.style.display = ''
            pairingCancelBtn.textContent = copy.pairingCancel
          }
        } else {
          pairingStatusEl.textContent = ''
          pairingRequestBtn.textContent = copy.pairingRequest
        }
      }
      function pairingFinish(phase, errorText) {
        pairingClearTimer()
        pairingAbortActive()
        pairingState.epoch += 1
        pairingState.inFlight = false
        pairingState.cancelInFlight = false
        pairingState.errorText = errorText || ''
        pairingState.phase = phase
        if (phase === 'denied' || phase === 'cancelled' || phase === 'expired') pairingResetCredential()
        pairingRender()
      }
      function pairingTransientFailure() {
        if (pairingState.phase === 'done') return
        pairingState.retryCount += 1
        if (pairingState.retryCount <= 3) {
          pairingState.errorText = copy.pairingErrTransient
          pairingRender()
          var delay = Math.min(10000, pairingState.pollIntervalMs * Math.pow(2, pairingState.retryCount - 1))
          pairingSchedule(delay)
          return
        }
        pairingClearTimer()
        pairingState.phase = 'poll-error'
        pairingState.errorText = copy.pairingErrPollFailed
        pairingRender()
      }
      function pairingHandleTerminal(result) {
        var data = result.data || {}
        if (result.status === 200 && (data.status === 'denied' || data.status === 'cancelled' || data.status === 'expired')) {
          pairingFinish(data.status)
          return true
        }
        if (result.status === 200 && data.status === 'completed') {
          pairingClearTimer()
          pairingAbortActive()
          pairingState.epoch += 1
          pairingState.inFlight = false
          pairingState.cancelInFlight = false
          pairingState.errorText = ''
          pairingState.phase = 'done'
          pairingRender()
          window.location.href = '/'
          return true
        }
        return false
      }
      function pairingPoll() {
        if (pairingState.inFlight) return
        if (pairingState.id === '' || pairingState.secret === '') return
        if (pairingState.phase !== 'pending' && pairingState.phase !== 'poll-error') return
        var epoch = ++pairingState.epoch
        pairingState.inFlight = true
        pairingClearTimer()
        pairingRender()
        pairingPost('/api/auth/pairing/status', { id: pairingState.id, secret: pairingState.secret })
          .then(function (result) {
            if (pairingState.epoch !== epoch) return
            if (pairingHandleTerminal(result)) return
            pairingState.inFlight = false
            var data = result.data || {}
            if (result.status === 200 && data.status === 'pending') {
              pairingState.phase = 'pending'
              pairingState.errorText = ''
              pairingState.retryCount = 0
              pairingRender()
              pairingSchedule(pairingState.pollIntervalMs)
              return
            }
            if (result.status === 429) {
              pairingState.errorText = ''
              pairingRender()
              pairingSchedule(pairingState.pollIntervalMs)
              return
            }
            if (result.status === 400) {
              pairingFinish('expired', copy.pairingErrStatusUnknown)
              return
            }
            pairingTransientFailure()
          })
          .catch(function () {
            if (pairingState.epoch !== epoch) return
            pairingState.inFlight = false
            pairingTransientFailure()
          })
      }
      function pairingRequest() {
        if (pairingState.inFlight || pairingState.cancelInFlight) return
        if (pairingState.phase === 'pending' || pairingState.phase === 'requesting' || pairingState.phase === 'done') return
        if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
          pairingState.phase = 'error'
          pairingResetCredential()
          pairingState.errorText = copy.pairingErrNoCrypto
          pairingRender()
          return
        }
        if (pairingState.id === '' || pairingState.secret === '') {
          var credential = pairingNewCredential()
          pairingState.id = credential.id
          pairingState.secret = credential.secret
          pairingState.code = ''
        }
        pairingClearTimer()
        pairingAbortActive()
        var epoch = ++pairingState.epoch
        pairingState.phase = 'requesting'
        pairingState.inFlight = true
        pairingState.errorText = ''
        pairingState.expiryChecked = false
        pairingState.retryCount = 0
        pairingRender()
        pairingPost('/api/auth/pairing/request', { id: pairingState.id, secret: pairingState.secret })
          .then(function (result) {
            if (pairingState.epoch !== epoch) return
            pairingState.inFlight = false
            var data = result.data || {}
            if (result.status === 200 && typeof data.code === 'string' && data.code.length === 8) {
              pairingState.code = data.code
              pairingState.expiresAt = Date.now() + (typeof data.expiresInMs === 'number' && data.expiresInMs > 0 ? data.expiresInMs : 300000)
              pairingState.pollIntervalMs = typeof data.pollIntervalMs === 'number' && data.pollIntervalMs >= 500 ? data.pollIntervalMs : 2000
              pairingState.phase = 'pending'
              pairingState.errorText = ''
              pairingRender()
              pairingSchedule(pairingState.pollIntervalMs)
              return
            }
            if (result.status === 429) {
              pairingState.phase = 'error'
              pairingState.errorText = copy.pairingErrRateLimited
              pairingRender()
              return
            }
            if (result.status === 409) {
              pairingState.phase = 'error'
              pairingState.errorText = copy.pairingErrNoAdmin
              pairingRender()
              return
            }
            if (result.status === 400) {
              pairingResetCredential()
              pairingState.phase = 'error'
              pairingState.errorText = copy.pairingErrInvalid
              pairingRender()
              return
            }
            pairingState.phase = 'error'
            pairingState.errorText = copy.pairingErrUncertain
            pairingRender()
          })
          .catch(function () {
            if (pairingState.epoch !== epoch) return
            pairingState.inFlight = false
            pairingState.phase = 'error'
            pairingState.errorText = copy.pairingErrUncertain
            pairingRender()
          })
      }
      function pairingPrimaryAction() {
        if (pairingState.phase === 'poll-error') {
          pairingState.retryCount = 0
          pairingState.errorText = ''
          pairingPoll()
          return
        }
        pairingRequest()
      }
      function pairingCancel() {
        if (pairingState.cancelInFlight) return
        if (pairingState.id === '' || pairingState.secret === '') return
        var phase = pairingState.phase
        if (phase !== 'pending' && phase !== 'poll-error' && phase !== 'error' && phase !== 'requesting') return
        // A creation whose outcome is unknown (error/requesting) has no local
        // ticket yet; cancelling it is reported as a plain cancellation even
        // if the server answers 'expired' for the never-created credential.
        var wasUncertain = phase === 'error' || phase === 'requesting'
        pairingState.cancelInFlight = true
        pairingClearTimer()
        pairingAbortActive()
        pairingState.inFlight = false
        var epoch = ++pairingState.epoch
        pairingState.errorText = ''
        pairingRender()
        pairingPost('/api/auth/pairing/cancel', { id: pairingState.id, secret: pairingState.secret })
          .then(function (result) {
            if (pairingState.epoch !== epoch) return
            pairingState.cancelInFlight = false
            var data = result.data || {}
            if (wasUncertain && result.status === 200 && data.status === 'expired') {
              pairingFinish('cancelled')
              return
            }
            if (pairingHandleTerminal(result)) return
            // The cancellation outcome is unknown (for example a lost
            // response): keep the credentials and resume polling so the
            // browser cannot get stuck on a request that may be gone.
            pairingState.cancelInFlight = false
            pairingState.inFlight = false
            pairingState.phase = 'pending'
            pairingState.errorText = copy.pairingErrCancelUncertain
            pairingState.retryCount = 0
            pairingRender()
            pairingSchedule(pairingState.pollIntervalMs)
          })
          .catch(function () {
            if (pairingState.epoch !== epoch) return
            pairingState.cancelInFlight = false
            pairingState.inFlight = false
            pairingState.phase = 'pending'
            pairingState.errorText = copy.pairingErrCancelUncertain
            pairingState.retryCount = 0
            pairingRender()
            pairingSchedule(pairingState.pollIntervalMs)
          })
      }
      function pairingFinalCheck(retried) {
        if (pairingState.id === '' || pairingState.secret === '') return
        if (pairingState.inFlight || pairingState.cancelInFlight) return
        var epoch = ++pairingState.epoch
        pairingState.inFlight = true
        pairingRender()
        pairingPost('/api/auth/pairing/status', { id: pairingState.id, secret: pairingState.secret })
          .then(function (result) {
            if (pairingState.epoch !== epoch) return
            if (pairingHandleTerminal(result)) return
            pairingState.inFlight = false
            if (result.status === 429 && !retried) {
              window.setTimeout(function () {
                if (pairingState.epoch !== epoch) return
                pairingFinalCheck(true)
              }, pairingState.pollIntervalMs)
              return
            }
            pairingFinish('expired')
          })
          .catch(function () {
            if (pairingState.epoch !== epoch) return
            pairingState.inFlight = false
            pairingFinish('expired')
          })
      }
      function pairingTick() {
        if (pairingState.phase !== 'pending' && pairingState.phase !== 'poll-error') return
        var remaining = pairingRemainingSeconds()
        pairingCountdownEl.textContent = formatRemaining(remaining)
        if (remaining <= 0 && !pairingState.expiryChecked && !pairingState.inFlight && !pairingState.cancelInFlight) {
          pairingState.expiryChecked = true
          pairingClearTimer()
          pairingFinalCheck(false)
        }
      }
      pairingRequestBtn.addEventListener('click', function () { pairingPrimaryAction() })
      pairingCancelBtn.addEventListener('click', function () { pairingCancel() })
      window.setInterval(pairingTick, 500)
      // Whether the server wants a puzzle for this login. Stays false until an
      // answer says otherwise: a failed read must not block a login on a
      // deployment that never turned the switch on.
      var sliderEnabled = false
      var challengeId = ''
      // Puzzle geometry, straight from the server (never hardcoded here).
      var canvasWidth = ${CANVAS_WIDTH}
      var canvasHeight = ${CANVAS_HEIGHT}
      var pieceWidth = 0
      var pieceHeight = 0
      // Where the piece sits, in canvas units. It starts at the corner the
      // server names — deliberately not the slot's row, so lining it up is
      // real work on both axes rather than a straight slide.
      var pieceX = 0
      var pieceY = 0
      var startX = 0
      var startY = 0
      var hasDragged = false
      var dragging = false
      var dragStartPointerX = 0
      var dragStartPointerY = 0
      var dragStartX = 0
      var dragStartY = 0

      function sliderVisible() {
        return sliderEnabled && mode === 'login'
      }

      function updateSliderVisibility() {
        challengeField.style.display = sliderVisible() ? 'block' : 'none'
      }

      /** Places the piece by percentage, so it tracks the stage at any width. */
      function placePiece() {
        sliderPiece.style.left = (pieceX / canvasWidth * 100) + '%'
        sliderPiece.style.top = (pieceY / canvasHeight * 100) + '%'
        sliderPiece.style.width = (pieceWidth / canvasWidth * 100) + '%'
        sliderPiece.style.height = (pieceHeight / canvasHeight * 100) + '%'
      }

      /**
       * Displayed pixels per canvas unit — the drag delta needs this.
       *
       * One factor for both axes: the stage is the background image's own
       * aspect ratio, so a pixel is the same size whichever way it is measured.
       */
      function stageScale() {
        var rect = sliderStage.getBoundingClientRect()
        return rect.width > 0 ? rect.width / canvasWidth : 1
      }

      function clampX(value) {
        return Math.max(0, Math.min(canvasWidth - pieceWidth, value))
      }

      function clampY(value) {
        return Math.max(0, Math.min(canvasHeight - pieceHeight, value))
      }

      function onPointerDown(event) {
        if (!sliderVisible()) return
        dragging = true
        hasDragged = true
        dragStartPointerX = event.clientX
        dragStartPointerY = event.clientY
        dragStartX = pieceX
        dragStartY = pieceY
        // Keeps move/up events coming to the piece even when the pointer
        // leaves it, which is what makes a fast drag feel right.
        if (sliderPiece.setPointerCapture) sliderPiece.setPointerCapture(event.pointerId)
        sliderPiece.className = 'dragging'
        event.preventDefault()
      }

      function onPointerMove(event) {
        if (!dragging) return
        var scale = stageScale()
        // Free movement on both axes: the slot is not on the piece's row, so
        // the user has to line it up in two dimensions.
        pieceX = clampX(dragStartX + (event.clientX - dragStartPointerX) / scale)
        pieceY = clampY(dragStartY + (event.clientY - dragStartPointerY) / scale)
        placePiece()
        event.preventDefault()
      }

      function onPointerUp(event) {
        if (!dragging) return
        dragging = false
        sliderPiece.className = ''
        if (event.pointerId !== undefined && sliderPiece.releasePointerCapture) {
          try { sliderPiece.releasePointerCapture(event.pointerId) } catch (error) { /* already released */ }
        }
      }

      sliderPiece.addEventListener('pointerdown', onPointerDown)
      sliderPiece.addEventListener('pointermove', onPointerMove)
      sliderPiece.addEventListener('pointerup', onPointerUp)
      sliderPiece.addEventListener('pointercancel', onPointerUp)

      /**
       * Fetches a fresh puzzle (also used by the refresh button). Always resets the piece
       * to its start: the previous drop belonged to the previous picture, and
       * the server consumes a puzzle on every attempt either way.
       */
      function loadChallenge() {
        pieceX = startX
        pieceY = startY
        hasDragged = false
        dragging = false
        sliderPiece.className = ''
        challengeId = ''
        var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        return fetch('/api/auth/challenge' + (dark ? '?theme=dark' : ''))
          .then(function (res) { return res.ok ? res.json() : null })
          .then(function (data) {
            if (!data) return
            sliderEnabled = data.enabled === true
            if (sliderEnabled) {
              challengeId = data.id
              sliderBg.src = data.background
              sliderPiece.src = data.piece
              canvasWidth = data.width
              canvasHeight = data.height
              pieceWidth = data.pieceWidth
              pieceHeight = data.pieceHeight
              startX = data.startX
              startY = data.startY
              pieceX = startX
              pieceY = startY
              placePiece()
            }
            updateSliderVisibility()
          })
          .catch(function () {
            // Leave the field as it is: if the server does require a puzzle the
            // login attempt below is rejected with 'challengeExpired', which
            // fetches a new one and surfaces the failure there.
          })
      }

      fetch('/api/auth/status')
        .then(function (res) { return res.json() })
        .then(function (data) {
          // An already authenticated visitor normally belongs back in the app
          // — except before any admin account exists. A loopback caller is
          // implicitly trusted (no credentials, no session), so this page is
          // the *only* browser route to create the first admin: the index
          // never redirects a caller it trusts. Bouncing that caller would
          // close the last door, so keep them here and render registration.
          if (data.authenticated && data.registered) {
            if (inviteToken !== '') clearInviteHash()
            window.location.replace('/')
            return
          }
          mode = data.registered ? 'login' : 'register'
          if (mode === 'register') {
            subtitle.textContent = copy.subtitleRegister
            submitBtn.textContent = copy.submitRegister
            registerFields.style.display = 'block'
            password.autocomplete = 'new-password'
          } else {
            subtitle.textContent = copy.subtitleLogin
            submitBtn.textContent = copy.submitLogin
            registerFields.style.display = 'none'
            password.autocomplete = 'current-password'
          }
          if (mode === 'login') {
            pairingDivider.style.display = 'flex'
            pairingCard.style.display = 'block'
            pairingRender()
          } else {
            pairingDivider.style.display = 'none'
            pairingCard.style.display = 'none'
          }
          // The two reads race; each one re-applies visibility so whichever
          // lands last still shows the field for the mode we ended up in.
          updateSliderVisibility()
          if (inviteToken !== '' && data.registered) {
            var pendingInvite = inviteToken
            inviteToken = ''
            redeemInvite(pendingInvite)
          }
        })
        .catch(function () {
          errorEl.textContent = copy.errStatusFailed
        })

      captchaRefresh.addEventListener('click', function () { void loadChallenge() })
      void loadChallenge()

      function setError(message) {
        errorEl.textContent = message || ''
      }

      function redeemInvite(token) {
        subtitle.textContent = copy.subtitleInvite
        submitBtn.disabled = true
        fetch('/api/auth/invite/redeem', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-dsh-locale': uiLocale },
          body: JSON.stringify({ token: token })
        })
          .then(function (res) {
            if (res.ok) {
              clearInviteHash()
              window.location.href = '/'
              return
            }
            return res.json().catch(function () { return {} }).then(function (data) {
              setError((data && data.error) || copy.errInviteInvalid)
              subtitle.textContent = copy.subtitleLogin
              submitBtn.disabled = false
              // A lockout or server failure may not have consumed the token;
              // keep the fragment so a refresh can retry. Client errors and
              // invalid/expired invitations are terminal.
              if (res.status !== 429 && res.status < 500) clearInviteHash()
            })
          })
          .catch(function () {
            setError(copy.errInviteUncertain)
            subtitle.textContent = copy.subtitleLogin
            submitBtn.disabled = false
          })
      }

      form.addEventListener('submit', function (event) {
        event.preventDefault()
        setError('')
        var user = username.value.trim()
        var pass = password.value
        if (!user || !pass) {
          setError(copy.errMissingCredentials)
          return
        }
        if (mode === 'register' && pass !== passwordConfirm.value) {
          setError(copy.errPasswordMismatch)
          return
        }
        if (sliderVisible() && !hasDragged) {
          setError(copy.errDragPuzzle)
          return
        }

        submitBtn.disabled = true
        var endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login'
        var payload = { username: user, password: pass }
        if (sliderVisible()) {
          payload.challengeId = challengeId
          payload.challengeAnswer = Math.round(pieceX) + ',' + Math.round(pieceY)
        }
        fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-dsh-locale': uiLocale },
          body: JSON.stringify(payload)
        })
          .then(function (res) {
            if (res.ok) {
              window.location.href = '/'
              return
            }
            return res.json().catch(function () { return {} })
          })
          .then(function (data) {
            if (data && data.error) setError(data.error)
            // Every attempt consumes the challenge server-side, whatever went
            // wrong — the verifier runs *before* the password check precisely
            // so that a wrong password cannot be probed without paying for a
            // challenge. So whatever is on screen is spent, and the retry needs
            // a fresh one; fetching it now means it is solved and waiting by
            // the time the password has been retyped.
            if (data && data.error) void loadChallenge()
            // The puzzle was the thing that failed: make the user retype the
            // password too, so a half-filled form cannot be resubmitted against
            // a fresh puzzle by muscle memory alone.
            if (data && data.challengeExpired) {
              password.value = ''
              password.focus()
            }
          })
          .catch(function () {
            setError(copy.errLoginFailed)
          })
          .finally(function () {
            submitBtn.disabled = false
          })
      })
    })()
  </script>
</body>
</html>`

/**
 * Return the login page HTML with its initial `<html lang>` aligned to the
 * request's negotiated locale so the first frame matches before JS runs.
 * @param locale - negotiated UI locale (`'zh'` or `'en'`).
 */
export function renderLoginPageHtml(locale: UiLocale): string {
  const lang = locale === 'zh' ? 'zh-CN' : 'en'
  return LOGIN_PAGE_HTML.replace('<html lang="en">', `<html lang="${lang}">`)
}
