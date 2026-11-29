/**
 * The notification service extension (`@bacons/apple-targets`): every SlayZone push
 * passes it before it shows (the hub sets `mutable-content`). See
 * NotificationService.swift.
 * @type {import('@bacons/apple-targets/app.plugin').Config}
 */
module.exports = {
  type: 'notification-service',
  name: 'NotificationService',
  bundleIdentifier: '.notification-service',
  deploymentTarget: '16.4'
}
