import { GearSix } from "./icons";
import PopoutMenu from "./popout-menu";
import SettingSwitch from "./setting-switch";
import {
  blurredCover,
  showQueue,
  toggleBlurredCover,
  toggleShowQueue,
} from "../store/popoutSettings";

// The gear of the popout player
export default function PopoutSettings(props: {
  buttonClass: string;
  isSmall: boolean;
  hasRoomForQueue: boolean;
}) {
  return (
    <PopoutMenu
      label="Popout player settings"
      title="Settings"
      icon={<GearSix size={14} />}
      buttonClass={props.buttonClass}
      isSmall={props.isSmall}
      class="w-72 px-4 py-1.5"
    >
      <div class="[&_label]:py-1.5">
        <SettingSwitch
          label="Blurred cover as background"
          checked={blurredCover()}
          onToggle={toggleBlurredCover}
        />
        <SettingSwitch
          label="Show the queue"
          description={
            showQueue() && !props.hasRoomForQueue ? "Make the window larger to see it" : undefined
          }
          checked={showQueue()}
          onToggle={toggleShowQueue}
        />
      </div>
    </PopoutMenu>
  );
}
