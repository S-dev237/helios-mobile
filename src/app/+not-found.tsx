import { router } from 'expo-router';
import { Button, Notice, StackScreen } from '@/ui/primitives';

export default function NotFound() {
  return (
    <StackScreen title="Page introuvable">
      <Notice>Ce lien ne mène à aucun écran de Helios.</Notice>
      <Button label="Revenir au système" onPress={() => router.replace('/')} />
    </StackScreen>
  );
}
