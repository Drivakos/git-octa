import { Row } from './shared.jsx';

// Preferences: the Notifications page.

export function Notifications({ ui, toast }) {
  const turn = async (on) => {
    if (on && typeof Notification === 'function' && Notification.permission === 'denied') {
      toast('Desktop notifications are blocked for Git Octa by your system', 'error');
      return;
    }
    if (on && typeof Notification === 'function' && Notification.permission !== 'granted')
      await Notification.requestPermission();
    ui.setDesktopNotifications(on);
  };
  return (
    <>
      <Row
        label="System notifications"
        help="Allow Git Octa to send desktop notifications: when a push, pull, fetch or other action finishes or fails, or when an update has installed, while the window isn't focused."
      >
        <input
          type="checkbox"
          checked={!!ui.desktopNotifications}
          onChange={(e) => turn(e.target.checked)}
          data-test="desktop-notifications"
        />
      </Row>
    </>
  );
}
