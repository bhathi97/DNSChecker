<script setup lang="ts">
/**
 * Main DNS lookup UI — IP and URL lookup forms with results display.
 * All DNS logic is delegated to ../services/dnsService.ts
 */
import { ref } from "vue";
import {
  groupedRecordList,
  lookupIp,
  lookupUrl,
  type IpLookupResponse,
  type UrlLookupResponse,
} from "../services/dnsService";

const ipInput = ref("");
const urlInput = ref("");
const ipResult = ref<IpLookupResponse | null>(null);
const urlResult = ref<UrlLookupResponse | null>(null);
const ipLoading = ref(false);
const urlLoading = ref(false);
const ipError = ref("");
const urlError = ref("");

/** Submit IP lookup form — calls lookupIp() and displays results or error. */
async function onLookupIp(): Promise<void> {
  ipError.value = "";
  ipResult.value = null;
  ipLoading.value = true;

  try {
    ipResult.value = await lookupIp(ipInput.value.trim());
  } catch (error) {
    ipError.value =
      error instanceof Error ? error.message : "Failed to look up IP address.";
  } finally {
    ipLoading.value = false;
  }
}

/** Submit URL lookup form — calls lookupUrl() and displays records or error. */
async function onLookupUrl(): Promise<void> {
  urlError.value = "";
  urlResult.value = null;
  urlLoading.value = true;

  try {
    urlResult.value = await lookupUrl(urlInput.value.trim());
  } catch (error) {
    urlError.value =
      error instanceof Error ? error.message : "Failed to resolve URL.";
  } finally {
    urlLoading.value = false;
  }
}
</script>

<template>
  <div class="layout">
    <header class="hero">
      <div class="hero-grid">
        <div class="brand-icon">MDC</div>
        <div class="hero-copy">
          <p class="eyebrow">MyDnsChecker</p>
          <h1>DNS Lookup</h1>
          <p class="subtitle">
            Enter an IP to see related URLs, or enter a URL to see its IP
            address and DNS records.
          </p>
        </div>
      </div>
    </header>

    <main class="lookup-grid">
      <article class="card">
        <h2>Lookup by IP</h2>

        <form class="form" @submit.prevent="onLookupIp">
          <label for="ip-input">IP Address</label>
          <div class="form-grid">
            <input
              id="ip-input"
              v-model="ipInput"
              type="text"
              placeholder="e.g. 2.2.2.2"
              required
            />
            <button
              type="submit"
              class="primary-btn"
              :disabled="ipLoading || !ipInput.trim()"
            >
              {{ ipLoading ? "Looking up..." : "Lookup IP" }}
            </button>
          </div>
        </form>

        <p v-if="ipError" class="error">{{ ipError }}</p>

        <div v-if="ipResult" class="result">
          <div class="result-header">
            <span class="badge">IP</span>
            <strong>{{ ipResult.ipAddress }}</strong>
          </div>

          <p v-if="ipResult.providers.length" class="providers">
            {{ ipResult.providers.join(", ") }}
          </p>

          <div class="result-grid">
            <div v-if="ipResult.relatedUrls.length" class="result-block">
              <h3>Related URLs</h3>
              <ul>
                <li v-for="url in ipResult.relatedUrls" :key="url">
                  {{ url }}
                </li>
              </ul>
            </div>
            <p v-else class="empty result-block">
              No related URLs found for this IP.
            </p>

            <div
              v-if="ipResult.reverseDnsHostnames.length"
              class="result-block"
            >
              <h3>Reverse DNS</h3>
              <ul>
                <li v-for="host in ipResult.reverseDnsHostnames" :key="host">
                  {{ host }}
                </li>
              </ul>
            </div>
          </div>
        </div>
      </article>

      <article class="card">
        <h2>Lookup by URL</h2>

        <form class="form" @submit.prevent="onLookupUrl">
          <label for="url-input">URL or Hostname</label>
          <div class="form-grid">
            <input
              id="url-input"
              v-model="urlInput"
              type="text"
              placeholder="e.g. admin.example.com"
              required
            />
            <button
              type="submit"
              class="primary-btn"
              :disabled="urlLoading || !urlInput.trim()"
            >
              {{ urlLoading ? "Resolving..." : "Lookup URL" }}
            </button>
          </div>
        </form>

        <p v-if="urlError" class="error">{{ urlError }}</p>

        <div v-if="urlResult" class="result">
          <div class="result-header">
            <span class="badge">URL</span>
            <strong>{{ urlResult.url }}</strong>
          </div>

          <p v-if="urlResult.providers.length" class="providers">
            {{ urlResult.providers.join(", ") }}
          </p>

          <div class="result-grid">
            <div class="result-block">
              <h3>Hostname</h3>
              <p>{{ urlResult.hostname }}</p>
            </div>

            <div
              v-if="urlResult.resolutionPath.length > 1"
              class="result-block result-block-full"
            >
              <h3>Resolution Path</h3>
              <div class="resolution-path">
                <template
                  v-for="(step, index) in urlResult.resolutionPath"
                  :key="`${step.type}-${step.value}-${index}`"
                >
                  <span v-if="index > 0" class="path-arrow" aria-hidden="true"
                    >→</span
                  >
                  <span class="path-step" :class="`path-step-${step.type}`">{{
                    step.value
                  }}</span>
                </template>
              </div>
              <p class="path-hint">
                DNS calls this hostname, then each CNAME, then resolves to the
                IP.
              </p>
            </div>

            <div v-if="urlResult.ipAddresses.length" class="result-block">
              <h3>IP Address(es)</h3>
              <ul>
                <li v-for="ip in urlResult.ipAddresses" :key="ip">{{ ip }}</li>
              </ul>
            </div>
            <p v-else class="empty result-block">
              No IP addresses found for this URL.
            </p>

            <div
              v-for="group in groupedRecordList(urlResult.records)"
              :key="group.key"
              class="result-block result-block-full"
            >
              <h3>{{ group.key }} Records</h3>
              <ul class="record-list">
                <li
                  v-for="(record, index) in group.value"
                  :key="`${group.key}-${index}`"
                >
                  <span class="record-value">{{ record.value }}</span>
                  <span class="provider-tag">{{ record.provider }}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </article>
    </main>
  </div>
</template>

<style scoped src="./DnsLookup.css"></style>
