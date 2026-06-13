/**
 * Animated coding-style background composable.
 *
 * Draws drifting code snippets on a dark canvas with a subtle grid.
 * Used by CodeBackground.vue — starts on mount, cleans up on unmount.
 */

import { onMounted, onUnmounted, type Ref } from "vue";

interface CodeLine {
  text: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  opacity: number;
  size: number;
}

/** Sample snippets shown in the background (DNS / dev themed). */
const CODE_SNIPPETS = [
  "dns.resolve(hostname)",
  "query type=A",
  "await lookupIp(ip)",
  "reverse_dns(ptr)",
  'fetch("/dns-query")',
  "const records = []",
  "hostname.toLowerCase()",
  "cloudflare-dns.com",
  "crt.sh/?q=",
  "ipAddress.trim()",
  "relatedUrls.push(domain)",
  "Promise.all(queries)",
  "type=AAAA",
  "normalizeHostname(url)",
  "providers.map(p => p.label)",
  "if (Status !== 0) return []",
  "parseDnsAnswers(response)",
  "// reverse IP lookup",
  "export async function lookupUrl",
  "relatedUrls.sort()",
  "hackertarget.com/reverse",
  "encodeURIComponent(name)",
  "Accept: application/dns-json",
  "getCachedUrls(ip)",
  "in-addr.arpa",
  "dig +short example.com",
  "nslookup admin.site.com",
  "whois 2.2.2.2",
  "traceroute target.host",
];

/**
 * Vue composable that animates a canvas with floating code lines.
 *
 * @param canvasRef - Ref to the HTML canvas element
 */
export function useCodeBackground(canvasRef: Ref<HTMLCanvasElement | null>) {
  let animationId = 0;
  let lines: CodeLine[] = [];

  const onResize = () => resize();

  /** Pick a random code snippet from the predefined list. */
  function randomSnippet(): string {
    return CODE_SNIPPETS[Math.floor(Math.random() * CODE_SNIPPETS.length)]!;
  }

  /** Resize canvas to window size and reinitialize floating lines. */
  function resize(): void {
    const canvas = canvasRef.value;
    if (!canvas) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    initLines(window.innerWidth, window.innerHeight);
  }

  /** Create floating code lines based on viewport size. */
  function initLines(width: number, height: number): void {
    const count = Math.floor((width * height) / 28000) + 12;
    lines = Array.from({ length: Math.min(count, 36) }, () => ({
      text: randomSnippet(),
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.45,
      vy: (Math.random() - 0.5) * 0.35,
      opacity: 0.06 + Math.random() * 0.14,
      size: 11 + Math.floor(Math.random() * 4),
    }));
  }

  /** Main animation loop — clears canvas, draws grid, moves and renders each line. */
  function animate(): void {
    const canvas = canvasRef.value;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }

    const width = window.innerWidth;
    const height = window.innerHeight;

    ctx.fillStyle = "#080808";
    ctx.fillRect(0, 0, width, height);
    drawGrid(ctx, width, height);

    for (const line of lines) {
      line.x += line.vx;
      line.y += line.vy;

      // Wrap around screen edges
      if (line.x < -420) line.x = width + 40;
      else if (line.x > width + 420) line.x = -40;
      if (line.y < -30) line.y = height + 20;
      else if (line.y > height + 30) line.y = -20;

      // Occasionally swap snippet text
      if (Math.random() < 0.002) {
        line.text = randomSnippet();
      }

      ctx.font = `${line.size}px "JetBrains Mono", Consolas, monospace`;
      ctx.fillStyle = `rgba(0, 255, 136, ${line.opacity})`;
      ctx.fillText(line.text, line.x, line.y);
    }

    animationId = requestAnimationFrame(animate);
  }

  /** Draw faint grid lines for a terminal/IDE aesthetic. */
  function drawGrid(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    ctx.strokeStyle = "rgba(0, 255, 136, 0.03)";
    ctx.lineWidth = 1;

    for (let x = 0; x < width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    for (let y = 0; y < height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  }

  onMounted(() => {
    resize();
    window.addEventListener("resize", onResize);
    animationId = requestAnimationFrame(animate);
  });

  onUnmounted(() => {
    cancelAnimationFrame(animationId);
    window.removeEventListener("resize", onResize);
  });
}
