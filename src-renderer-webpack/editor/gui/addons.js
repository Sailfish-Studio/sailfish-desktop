import SettingsStore from '@sailfish/editor/src/addons/settings-store-singleton';
import AddonChannels from '@sailfish/editor/src/addons/channels';
import runAddons from '@sailfish/editor/src/addons/entry.js';

AddonChannels.reloadChannel.addEventListener('message', () => {
  location.reload();
});

AddonChannels.changeChannel.addEventListener('message', e => {
  SettingsStore.setStoreWithVersionCheck(e.data);
});

runAddons();
