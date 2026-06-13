<script setup lang="ts">
import { ref } from 'vue';
import { useCodeBackground } from '../composables/useCodeBackground';

const canvasRef = ref<HTMLCanvasElement | null>(null);
useCodeBackground(canvasRef);
</script>

<template>
  <canvas ref="canvasRef" class="code-canvas" aria-hidden="true" />
</template>

<style scoped>
.code-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  pointer-events: none;
  background: #080808;
}
</style>
