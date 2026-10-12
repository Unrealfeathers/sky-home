<script setup lang="ts">
import type { Component } from 'vue'

/** 图标外壳 */
defineProps<{
  icon: Component
  /** 可选: 直接覆盖字号, 不传则继承父级 font-size */
  size?: string
}>()
</script>

<template>
  <span class="appIcon" :style="size ? { fontSize: size } : undefined" aria-hidden="true">
    <component :is="icon" />
  </span>
</template>

<style scoped>
.appIcon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1em;
  height: 1em;
  line-height: 1;
  vertical-align: -0.125em;
}

.appIcon :deep(svg) {
  width: 1em;
  height: 1em;
  display: block;
  fill: currentColor;
}
</style>
