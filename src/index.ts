import 'expo-router/entry';
import { observeOnce } from '@/composition';
import { defineBackgroundWatch } from '@/infrastructure/device/background';

// Here and not in a route: woken by the system with no screen, the app never loads its routes.
defineBackgroundWatch(observeOnce);
