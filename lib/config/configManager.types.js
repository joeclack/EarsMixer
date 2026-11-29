/**
 * @typedef {Object} OSCConfig
 * @property {number} port
 */

/**
 * @typedef {Object} ServerConfig
 * @property {string} ip
 * @property {number} port
 * @property {string} [name] - Server name apps show when they find this server; blank uses the computer name.
 * @property {string} [publicUrl] - Custom mixer link and QR code address; blank uses the server address.
 */

/**
 * @typedef {Object} DeskConfig
 * @property {string} ip
 * @property {number} port
 */

/**
 * @typedef {Object} AppGlobalConfig
 * @property {boolean} debug
 * @property {ServerConfig} server
 * @property {OSCConfig} osc
 * @property {DeskConfig} desk
 */



/**
 * @typedef {Object} AuxConfig
 * @property {boolean} enabled - Whether the aux is enabled
 * @property {string} colour - Hexadecimal color string (e.g., "#993333")
 * @property {string} icon - Path or identifier for the icon
 */

/**
 * @typedef {Object} ChannelConfig
 * @property {boolean} enabled - Whether the channel is enabled
 * @property {number} displayOrder - The display or processing order
 * @property {string} title - The display name of the channel
 * @property {string} [colour] - Hexadecimal colour string (e.g., "#993333"), or "" for none
 * @property {string} icon - Path or identifier for the icon
 */

/**
 * The AUX mixes and channels shown to musicians, saved in state.json.
 * @typedef {Object} AppWebmixerPreset
 * @property {AuxConfig[]} auxes
 * @property {ChannelConfig[]} channels
 * @property {ChannelLink[]} [links] - Linked channel pairs; see lib/channel-links.js
 */

/**
 * Two desk channels musicians control with one fader. The server keeps their
 * send levels and mutes the same; pan stays per channel.
 * @typedef {Object} ChannelLink
 * @property {string} id
 * @property {string} name - The name musicians see, such as "Guitar 1"
 * @property {[number, number]} channels - Desk channel numbers; the app writes the first
 */
