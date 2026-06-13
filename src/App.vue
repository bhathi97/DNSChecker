<script setup lang="ts">
import CodeBackground from './components/CodeBackground.vue';
import DnsLookup from './components/DnsLookup.vue';
</script>

<template>
  <CodeBackground />
  <div class="content">
    <DnsLookup />
  </div>
</template>

<style scoped>
.content {
  position: relative;
  z-index: 2;
  min-height: 100vh;
  min-height: 100dvh;
}
</style>
