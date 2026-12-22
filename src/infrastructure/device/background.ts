import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

const TASK = 'helios.watch';
/** Minutes. The system's minimum: it decides the moment, and a tracker's fault can wait a quarter of an hour. */
const INTERVAL = 15;

/** To call from the entry file: the system may wake the app with no screen, and no route is loaded then. */
export function defineBackgroundWatch(observe: () => Promise<void>): void {
  if (Platform.OS === 'web') return;
  TaskManager.defineTask(TASK, async () => {
    try {
      await observe();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export async function setBackgroundWatch(enabled: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  const registered = await TaskManager.isTaskRegisteredAsync(TASK);
  if (enabled && !registered) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: INTERVAL });
  if (!enabled && registered) await BackgroundTask.unregisterTaskAsync(TASK);
}
