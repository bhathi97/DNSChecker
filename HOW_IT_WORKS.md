# How MyDnsChecker Works

A simple guide to understanding the app architecture and DNS lookup flow.

---

## 1. Big picture

```
Browser (Vue app)
    │
    ├── User enters URL ──► dnsService.lookupUrl()
    │                           │
    │                           ├── Cloudflare DNS  ──┐
    │                           ├── Google DNS      ──┼──► DNS records + IPs
    │                           └── Quad9 DNS       ──┘
    │
    └── User enters IP ──► dnsService.lookupIp()
                                │
                                ├── PTR (reverse DNS) via Cloudflare/Google/Quad9
                                ├── HackerTarget (domains on this IP)
                                ├── crt.sh (SSL certificate history)
                                └── Session cache (URLs you looked up earlier)
```

**No backend server.** Everything runs in your browser using public APIs.

---

## 2. App startup

1. `main.ts` mounts the Vue app
2. `App.vue` renders:
   - `CodeBackground.vue` — animated dark coding background
   - `DnsLookup.vue` — the main lookup UI

---

## 3. URL lookup flow (`lookupUrl`)

**User input:** `admin.example.com` or `https://admin.example.com`

### Step 1 — Normalize
`normalizeHostname()` strips protocol/path and lowercases:
→ `admin.example.com`

### Step 2 — Query DNS (parallel)
For each provider (Cloudflare, Google, Quad9) and each record type (A, AAAA, CNAME, MX, NS, TXT):

```
GET https://cloudflare-dns.com/dns-query?name=admin.example.com&type=A
Header: Accept: application/dns-json
```

Response example:
```json
{
  "Status": 0,
  "Answer": [{ "data": "3.18.136.174" }]
}
```

### Step 3 — Merge results
- Collect all records from all providers
- Extract IP addresses from A and AAAA records
- Remove duplicates
- Cache URL→IP in memory (for later IP lookups)

### Step 4 — Return to UI
```typescript
{
  url: "admin.example.com",
  hostname: "admin.example.com",
  ipAddresses: ["3.18.136.174"],
  records: [{ type: "A", value: "3.18.136.174", provider: "Cloudflare" }, ...],
  providers: ["Cloudflare", "Google"]
}
```

---

## 4. IP lookup flow (`lookupIp`)

**User input:** `3.18.136.174`

Three lookups run **in parallel**:

### A) Reverse DNS (PTR)
IP is converted to reverse form:
```
3.18.136.174  →  174.136.18.3.in-addr.arpa
```
Then PTR record is queried → often returns AWS hostname like `ec2-3-18-136-174.us-east-2.compute.amazonaws.com`

### B) HackerTarget reverse IP
```
GET https://api.hackertarget.com/reverseiplookup/?q=3.18.136.174
```
Returns plain-text list of domains hosted on that IP:
```
admin.example.com
api.example.com
example.com
```

### C) crt.sh certificate search
```
GET https://crt.sh/?q=3.18.136.174&output=json
```
Finds domains that had SSL certificates issued for that IP.

### D) Session cache
If you previously looked up `admin.example.com` → `3.18.136.174`, that URL appears here too.

### Result
- **Reverse DNS** = PTR hostnames (official reverse record)
- **Related URLs** = domains from HackerTarget + crt.sh + cache (excluding PTR duplicates)

---

## 5. Why URL → IP is easy, but IP → URL is hard

| Direction | How DNS works | Difficulty |
|-----------|---------------|------------|
| URL → IP | Every domain has an **A record** pointing to an IP | Easy — standard DNS |
| IP → URL | No standard DNS record lists all domains on an IP | Hard — needs reverse IP databases |

That's why IP lookup uses multiple sources (PTR, HackerTarget, crt.sh) — no single free API knows every domain on an IP.

---

## 6. Vue component roles

| File | Role |
|------|------|
| `DnsLookup.vue` | Forms, loading states, displays results |
| `dnsService.ts` | All DNS API calls and data processing |
| `useCodeBackground.ts` | Canvas animation (visual only, no DNS logic) |
| `CodeBackground.vue` | Wraps the canvas element |

---

## 7. Key functions reference

| Function | Purpose |
|----------|---------|
| `lookupUrl(url)` | URL → DNS records + IPs |
| `lookupIp(ip)` | IP → related domains + reverse DNS |
| `queryProvider()` | Single DNS-over-HTTPS request |
| `reverseDnsFromProvider()` | PTR lookup for an IP |
| `reverseIpFromHackerTarget()` | Domains hosted on IP |
| `reverseIpFromCrtSh()` | Domains from SSL certificates |
| `normalizeHostname()` | Clean user input to hostname |
| `toPtrName()` | IP → in-addr.arpa for reverse DNS |
| `rememberUrlIps()` | Cache URL→IP in session |
| `groupedRecordList()` | Group records by type for UI |

---

## 8. Limitations

- **Session cache only** — refreshing the page clears cached URL→IP mappings
- **Rate limits** — HackerTarget has daily limits on free tier
- **Not exhaustive** — reverse IP won't find every domain on shared hosting
- **CORS** — some APIs may block browser requests; HackerTarget uses a proxy fallback

---

## 9. Example walkthrough

1. Look up `admin.ceylincoworks.com`
   - Gets IP: `3.18.136.174`
   - Cached in memory

2. Look up `3.18.136.174`
   - PTR: `ec2-3-18-136-174.us-east-2.compute.amazonaws.com`
   - Related URLs: `admin.ceylincoworks.com`, `ceylincoworks.com`, etc.
   - Includes cached URL from step 1

This bidirectional flow is the core value of the app.
