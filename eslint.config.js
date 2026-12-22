// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/** The layers only look inwards: ui → application → domain, and infrastructure → application. */
const layer = (files, forbidden) => ({
  files,
  rules: { 'no-restricted-imports': ['error', { patterns: [{ group: forbidden, message: 'Layer order: see docs/architecture.md.' }] }] },
});

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', '.expo/*'] },
  layer(['src/domain/**'], ['@/*', 'react', 'react-native', 'expo-*', '@tanstack/*']),
  layer(['src/application/**'], ['@/infrastructure/*', '@/ui/*', '@/app/*', 'react', 'react-native', 'expo-*']),
  layer(['src/infrastructure/**'], ['@/ui/*', '@/app/*']),
]);
