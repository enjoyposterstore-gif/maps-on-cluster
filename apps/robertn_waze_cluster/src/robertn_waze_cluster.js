// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const someipBuilders = require('oap-sdk/src/someip/someipBuilders');
const i18n = require('./i18n.js');
const { WazeClusterControl, SHOWN_ON, SPEED_MODES, MAP_COLOURS, TURN_CARD_MODES } = require('./waze_cluster_control.js');
const { LogsControl, ROWS: LOGS_ROWS } = require('./logs_control.js');
const { MAIN, LOGS, HINTS } = require('./previews.js');
const { ProfileSync, sessionReader } = require('./profile_sync.js');
const { CarInputs } = require('./car_inputs.js');

const logger = logging.getSDKLogger();

const STATE_NAME = 'ST_OnlineApps_WazeCluster';
const STATUS_NAME = 'wocStatus';
const MAP_NAME = 'wocMap';
const MAP_RESTART_NAME = 'wocMapRestart';
const MAP_RESTART_STATUS_NAME = 'wocMapRestartStatus';
const ENABLE_NAME = 'wocEnable';
const DISABLE_NAME = 'wocDisable';
const RESTART_NAME = 'wocRestart';
const RESTART_STATUS_NAME = 'wocRestartStatus';
const WIFI_NAME = 'wocWifi';
const WIFI_HINT_NAME = 'wocWifiHint';
const CP_COLOURS_NAME = 'wocCpColours';
const CP_SAME_VIEW_NAME = 'wocCpSameView';
const CP_SAME_VIEW_OFF_NAME = 'wocCpSameViewOff';
const LAYOUTS_PENDING_NAME = 'wocLayoutsPending';
const GUIDE_NAME = 'wocGuide';
const TURN_CARD_NAME = 'wocTurnCard';
const CP_TURN_CARD_NAME = 'wocTurnCardCp';
const TURN_CARD_SHOW_NAME = 'wocTurnCardShow';
const TURN_CARD_HINT_NAME = 'wocTurnCardHint';
const HEAD_GENERAL_NAME = 'wocHeadGeneral';
const SPEED_NAME = 'wocSpeed';
const SPEED_STATUS_NAME = 'wocSpeedStatus';
const CAR_NAME = 'wocCar';
const VIDEO_NAME = 'wocVideo';
const VIDEO_STATUS_NAME = 'wocVideoStatus';
const VIDEO_KEY_NAME = 'wocVideoKey';
const VIDEO_KEY_STATUS_NAME = 'wocVideoKeyStatus';
const SHOW_ON_NAME = 'wocShowOn';
const PROFILE_NAME = 'wocProfile';
const PROFILE_STATUS_NAME = 'wocProfileStatus';
const CAPTURE_NAME = 'wocCapture';
const CAPTURE_STATUS = 'wocCaptureStatus';
const LOGS_NAME = 'wocLogs';
const LOGS_STATE = 'ST_OnlineApps_WazeClusterLogs';
const LOGS_SAVE = 'wocLogsSave';
const LOGS_STATUS = 'wocLogsStatus';
const PREVIEW_NAME = 'wocPreview';
const LOGS_PREVIEW = 'wocLogsPreview';
const LOGS_URL = 'wocLogsUrl';
const LOGS_ROW_NAMES = Array.from({ length: LOGS_ROWS }, (_, i) => `wocLogsRow${i + 1}`);
const ROW_CHARS = 90;
const PRESS_DEDUPE_MS = 400;
const HIDE_SETTLE_MS = 800;
const LANG_INIT_WAIT_MS = 150;
const HMI_CONTEXT = ['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'];
const { t } = i18n;
const QR_DIR = path.join(fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir(),
    `robertn_waze_cluster_qr_${typeof process.getuid === 'function' ? process.getuid() : 'x'}`);
/* The app's own folder beside its package, kept over restarts (the steering
 * wheel button), and one gone at a head-unit restart (the video wanted). */
const DATA_DIR = process.env.WOC_APP_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const STATE_DIR = process.env.WOC_APP_STATE_DIR || path.join(fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir(),
    `robertn_waze_cluster_state_${typeof process.getuid === 'function' ? process.getuid() : 'x'}`);

/* A line as one row: no line breaks, at most ROW_CHARS characters. */
function oneRow(line) {
    const flat = line.replace(/\s+/g, ' ');
    return flat.length > ROW_CHARS ? `${flat.slice(0, ROW_CHARS - 1)}…` : flat;
}

/* RHMI event values arrive as booleans, or as 1/0 on some HMIs. */
function isTrue(raw) {
    return raw === true || raw === 'true' || raw === 1 || raw === '1';
}

class WazeClusterApp extends OnlineApp {
    constructor() {
        super();
        this._state = null;
        this._rhmiReady = false;
        this._components = {};
        this._actionById = {};
        this._lastPress = {};
        /* Show on and Own settings for this driver are hidden rows (uiDescription): this fork
         * shows the map on the cluster only, so there is nothing to choose. */
        this._focus = { name: MAP_RESTART_NAME };
        this._logsFocus = CAPTURE_NAME;
        this._written = {};
        this._visible = false;
        this._pages = { main: false, logs: false };
        this._shownPage = 'main';   /* the page last shown, which shows again when the app does */
        this._hideTimer = null;
        this._qr = { url: undefined, file: null, next: Date.now(), chain: Promise.resolve() };
        this._sawForeground = false;
        this._shutdownPromise = null;
        this._control = new WazeClusterControl({ log: logger });
        this._control.on('change', () => this._render());
        this._logs = new LogsControl({ log: logger });
        this._logs.on('change', () => this._renderLogs());
        /* the map settings per driver profile, page shown or not */
        this._profiles = new ProfileSync({ control: this._control, log: logger, readProfile: sessionReader(someipBuilders, logger) });
        this._profiles.on('change', () => this._render());
        this._control.setWriteTarget(() => this._profiles.writeTarget(), (w) => this._profiles.confirmWrite(w),
            () => this._profiles.loading());
        this._control.on('refused', () => this._profiles.load());
        this._control.patch.on('connect', () => this._profiles.load());
        /* the car's position, gear and steering wheel for the map service,
         * page shown or not, over the render's one connection */
        this._car = new CarInputs({
            builders: someipBuilders, log: logger, dataDir: DATA_DIR, stateDir: STATE_DIR,
            send: (msg) => this._control.render.send(msg), connected: () => this._control.render.connected()
        });
        this._car.on('change', () => this._render());

        this.on('initialized', () => {
            this._appInitialized()
                .catch((err) => logger.error(`robertn_waze_cluster init failed: ${err && err.message}`));
        });
        this.on('shutdown', (reason) => this._handleShutdown(reason));
        this.on('error', (err) => logger.warn(`OnlineApp error: ${err && err.message}`));
        this.on('entryPointExecute', (uuid) => this._onEntryPointExecute(uuid));
        this.on('changeVisibility', (data) => {
            if (data && data.visible === false) {
                this._setVisible(false);
            }
        });
    }

    _appInitialized() {
        const pkg = this._packageJson || {};
        logger.info(`robertn_waze_cluster ${this.getAppId()} v${pkg.version} starting`);
        this._profiles.start();
        this._control.holdRender(true);
        this._car.start();
        if (!this.rhmiApplication) {
            logger.info('no RhmiApplication for this start reason; initializing without a screen');
            return this.initialized();
        }
        const foregroundStart = this._startedForeground();
        const langReady = this._setupLanguage();
        return this._setupRhmi(langReady)
            .then(() => this._registerEntryPoints())
            .then(() => {
                // A foreground start declares itself ACTIVE before initialized()
                // reports the first app status, so the manager keeps it running.
                if (foregroundStart) {
                    this.registerActive();
                }
                return this.initialized();
            })
            .then(() => {
                if (foregroundStart) {
                    this._sawForeground = true;
                    this._setVisible(true);
                }
                const lastUuid = this.getLastExecutedEntryPointUuid &&
                    this.getLastExecutedEntryPointUuid();
                return lastUuid ? this._onEntryPointExecute(lastUuid) : undefined;
            });
    }

    _startedForeground() {
        const FOREGROUND_REASONS = ['ENTRY_POINT', 'LUM', 'BOOKMARK',
            'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];
        const data = this.getVisibilityData && this.getVisibilityData();
        const reason = (data && data.reason) || this.startReason;
        return FOREGROUND_REASONS.includes(reason);
    }

    /* ---- RHMI ---- */
    _setupRhmi(langReady) {
        const rhmi = this.rhmiApplication;
        this._state = rhmi.getByName(STATE_NAME);
        this._logsState = rhmi.getByName(LOGS_STATE);
        if (!this._state || !this._logsState) {
            return Promise.reject(new Error(`uiDescription has no ${STATE_NAME} or ${LOGS_STATE}`));
        }
        const names = [STATUS_NAME, MAP_NAME, MAP_RESTART_NAME, MAP_RESTART_STATUS_NAME, RESTART_STATUS_NAME, ENABLE_NAME, DISABLE_NAME, WIFI_NAME, WIFI_HINT_NAME, LAYOUTS_PENDING_NAME,
            CP_COLOURS_NAME, CP_SAME_VIEW_NAME, CP_SAME_VIEW_OFF_NAME, RESTART_NAME, GUIDE_NAME, TURN_CARD_NAME, TURN_CARD_SHOW_NAME, TURN_CARD_HINT_NAME,
            HEAD_GENERAL_NAME, SHOW_ON_NAME, PROFILE_NAME, PROFILE_STATUS_NAME, SPEED_NAME, SPEED_STATUS_NAME, CAR_NAME,
            VIDEO_NAME, VIDEO_STATUS_NAME, VIDEO_KEY_NAME, VIDEO_KEY_STATUS_NAME,
            CAPTURE_NAME, CAPTURE_STATUS, LOGS_NAME, LOGS_SAVE, LOGS_STATUS, LOGS_PREVIEW, LOGS_URL, PREVIEW_NAME, CP_TURN_CARD_NAME]
            .concat(LOGS_ROW_NAMES);
        names.forEach((name) => { this._components[name] = rhmi.getByName(name); });
        const missing = names.filter((name) => !this._components[name]);
        if (missing.length) {
            return Promise.reject(new Error(`uiDescription lacks ${missing.join(', ')}`));
        }
        this._bind(ENABLE_NAME, () => this._control.enableMap());
        this._bind(DISABLE_NAME, () => this._control.disableMap());
        this._bind(CP_SAME_VIEW_NAME, () => {
            /* as for the turn box: patchd's answer decides the tick */
            delete this._written[`selected:${CP_SAME_VIEW_NAME}`];
            this._control.toggleSameView();
        });
        this._bind(MAP_RESTART_NAME, () => this._control.restartMap());
        this._bind(RESTART_NAME, () => this._control.requestRestart());
        this._bind(GUIDE_NAME, () => {
            /* the HMI ticks or unticks the box itself; the render's answer
             * decides what it shows */
            delete this._written[`selected:${GUIDE_NAME}`];
            this._control.toggleGuidance();
        });
        this._bind(TURN_CARD_SHOW_NAME, () => this._control.showTurnCardExample());
        this._bind(CAR_NAME, () => {
            /* as for the turn box: the render's answer decides the tick */
            delete this._written[`selected:${CAR_NAME}`];
            this._control.toggleCarPicture();
            this._render();
        });
        this._bind(VIDEO_NAME, () => {
            delete this._written[`selected:${VIDEO_NAME}`];
            this._car.toggleVideo();
            this._render();
        });
        this._bind(VIDEO_KEY_NAME, () => this._car.startLearn());
        this._bind(PROFILE_NAME, () => {
            /* as for the turn box: patchd's answer decides the tick */
            delete this._written[`selected:${PROFILE_NAME}`];
            this._profiles.setOwn(!this._profiles.own);
            this._render();
        });
        // The SDK selects the item before the control can accept or refuse it.
        [[SHOW_ON_NAME, SHOWN_ON, (v) => this._control.showOn(v)], [TURN_CARD_NAME, TURN_CARD_MODES, (v) => this._control.setTurnCard(v)],
            [CP_TURN_CARD_NAME, TURN_CARD_MODES, (v) => this._control.setTurnCard(v)],
            [SPEED_NAME, SPEED_MODES, (v) => this._control.setSpeedMode(v)],
            [CP_COLOURS_NAME, MAP_COLOURS, (v) => this._control.setMapColours(v)]]
            .forEach(([name, values, set]) => this._components[name].on('action', (ev) => this._press(name, () => {
                delete this._written[`cell:${name}:SelectedItem`];
                set(values[ev && ev.row]);
                this._render();
            })));
        this._bind(CAPTURE_NAME, () => this._control.capture());
        this._bind(LOGS_NAME, () => Promise.resolve(rhmi.openState(LOGS_STATE))
            .catch((err) => logger.warn(`openState ${LOGS_STATE} failed: ${err && err.message}`)));
        this._bind(LOGS_SAVE, () => this._logs.save());
        this._bindFocus(Object.keys(MAIN), (name, row) => {
            this._focus = { name, row };
            this._renderPreview();
        });
        this._bindFocus([CAPTURE_NAME, LOGS_SAVE, LOGS_URL].concat(LOGS_ROW_NAMES), (name) => {
            this._logsFocus = name;
            this._renderLogsPreview();
        });
        // Presses also arrive as the application's raw 'userEvent'; both paths
        // land in _press, which keeps a press delivered twice to one.
        rhmi.on('userEvent', (ev) => {
            const entry = ev && ev.eventType === 'ACTION' && this._actionById[Number(ev.sourceId)];
            if (entry) {
                this._press(entry.name, entry.handler);
            }
        });
        rhmi.on('applicationStackChanged', (stack) => {
            // The app holds the foreground while the stack has a ROOT_APP slot;
            // the empty stack seen during startup is ignored.
            const keys = stack && typeof stack === 'object' ? Object.keys(stack) : [];
            if (!keys.length) {
                return;
            }
            if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                this._sawForeground = true;
                this._setVisible(true);
            } else if (this._sawForeground) {
                this._setVisible(false);
            }
        });
        rhmi.on('restoreHmi', () => {
            logger.info('RESTORE_HMI: re-pushing page content');
            this._written = {};
            this._qr.url = undefined;
            this._render();
            this._renderLogs();
        });
        this._state.on('visible', (event) => this._pageVisible('main', isTrue(event && event.visible)));
        this._logsState.on('visible', (event) => this._pageVisible('logs', isTrue(event && event.visible)));
        this._removeStaleQr();
        const waitLang = langReady ? Promise.race([langReady, new Promise((resolve) => {
            const tm = setTimeout(resolve, LANG_INIT_WAIT_MS);
            if (tm.unref) {
                tm.unref();
            }
        })]) : Promise.resolve();
        return Promise.all([this._state.updateResources(), this._logsState.updateResources(), waitLang]).then(() => {
            logger.info(`page ready: ${names.length} components found`);
            this._rhmiReady = true;
            this._render();
            this._renderLogs();
        });
    }

    /* The words follow the HMI's display language: read at start and on
     * each change; English until then, and without it. Never holds up the
     * start. */
    _setupLanguage() {
        logger.info(`languages: en ${i18n.codes().join(' ')}`);
        const [iface, instance] = HMI_CONTEXT;
        let proxy;
        return Promise.resolve()
            .then(() => someipBuilders.buildTypedProxy(iface, instance))
            .then((p) => { proxy = p; return proxy.init(); })
            .then(() => proxy.waitUntilAvailable())
            .then(() => proxy.currentDisplayLanguage.subscribe((v) => this._displayLanguage(v)))
            .then(() => proxy.currentDisplayLanguage.getValue())
            .then((v) => this._displayLanguage(v))
            .catch((err) => logger.warn(`display language unavailable from ${iface}: ${err && err.message}`));
    }

    _displayLanguage(value) {
        if (i18n.setHmiLanguage(value)) {
            logger.info(`display language ${value}: ${i18n.language()}`);
            if (this._rhmiReady) {
                this._render();
                this._renderLogs();
            }
        }
    }

    _bindFocus(names, show) {
        names.forEach((name) => this._components[name].on('focus', ({ row, value }) => {
            // Only value lists signal focus by row. Other controls also send
            // row 0 while the HMI lays out the page, even when hidden.
            if (this._written[`visible:${name}`] === false) return;
            const list = MAIN[name] && MAIN[name].choices;
            if (isTrue(value) || (list && value == null && row != null)) {
                show(name, row);
            }
        }));
    }

    _bind(name, handler) {
        const comp = this._components[name];
        let id = null;
        try {
            id = comp.getId();
        } catch (e) {
            id = null;
        }
        if (id !== null) {
            this._actionById[Number(id)] = { name, handler };
        }
        logger.info(`BIND OK: ${name} (id ${id})`);
        comp.on('action', () => this._press(name, handler));
    }

    _press(name, handler) {
        const now = Date.now();
        if (now - (this._lastPress[name] || 0) < PRESS_DEDUPE_MS) {
            return;
        }
        this._lastPress[name] = now;
        logger.info(`BUTTON ACTION ${name}`);
        try {
            handler();
        } catch (err) {
            logger.warn(`${name} failed: ${err && err.message}`);
        }
    }

    /* The app manager inserts the public tile from application.json, with its
     * name and icon from the manager's own bundles, and hands it to the app at
     * start; the SDK emits 'entryPointExecute' on a tap. The app leaves the
     * name and icon alone: its own bundles end with its process, and a tile
     * pointing at them shows no name once the manager stops the app. */
    _registerEntryPoints() {
        const descriptions = (this.appDescription &&
            this.appDescription.application.entryPoints) || [];
        const ours = this.getEntryPoints().find(
            (ep) => descriptions.some((d) => d.uuid === ep.getDescription().uuid));
        if (!ours) {
            return Promise.reject(new Error('no entry point handed over by the manager'));
        }
        const description = ours.getDescription();
        return ours.init()
            .then(() => this.rhmiApplication.mapEntryState(description.uuid, this._state))
            .then(() => ours.setAvailability('ENABLED'))
            .then(() => logger.info(`entry point ${description.name} ENABLED`));
    }

    _onEntryPointExecute(uuid) {
        if (this._shutdownPromise || !this.rhmiApplication || !uuid) {
            return Promise.resolve();
        }
        this._sawForeground = true;
        /* the tile opens the main page, whichever page the app was left on;
         * its stack change may have come first and opened the Logs page's socket */
        this._shownPage = 'main';
        this._pages.logs = false;
        this._logs.close();
        this._setVisible(true);
        return Promise.resolve(this.rhmiApplication.openEntryState(uuid))
            .catch((err) => logger.warn(`openEntryState failed: ${err && err.message}`));
    }

    /* ---- visibility ---- */
    /* One page shown or hidden. The logs socket follows the Logs page; the
     * app counts as hidden once neither page has shown for HIDE_SETTLE_MS. */
    _pageVisible(page, visible) {
        if (this._shutdownPromise) {
            return;
        }
        this._pages[page] = visible;
        if (visible) {
            this._shownPage = page;
        }
        if (page === 'logs') {
            if (visible) {
                this._logs.open();
                this._renderLogs();
            } else {
                this._logs.close();
            }
        }
        clearTimeout(this._hideTimer);
        this._hideTimer = null;
        if (visible) {
            const wasVisible = this._visible;
            this._sawForeground = true;
            this._setVisible(true);
            if (this._control.connectedPatch() && !this._profiles.loading() && (page === 'main' || !wasVisible)) {
                this._profiles.load();
            }
        } else if (!this._pages.main && !this._pages.logs) {
            this._hideTimer = setTimeout(() => {
                this._hideTimer = null;
                this._setVisible(false);
            }, HIDE_SETTLE_MS);
        }
    }

    _setVisible(visible) {
        if (!visible) {
            this._pages = { main: false, logs: false };
            this._logs.close();
        }
        if (this._shutdownPromise || this._visible === visible) {
            return;
        }
        this._visible = visible;
        logger.info(`page ${visible ? 'visible' : 'hidden'}`);
        this._reportVisibilityStatus(visible);
        if (visible) {
            this._control.open();
            /* back from an overlay or another app on the Logs page, which
             * says nothing of its own */
            if (this._shownPage === 'logs') {
                this._pages.logs = true;
                this._logs.open();
                this._renderLogs();
            }
        } else {
            this._control.close();
        }
    }

    _reportVisibilityStatus(visible) {
        if (!this._initialized || !this._appStatusService) {
            return;
        }
        const reports = visible ?
            [this.registerActive(), this.registerHmiVisible()] :
            [this.unregisterHmiVisible(), this.registerInactive()];
        reports.forEach((report) => Promise.resolve(report).catch((err) =>
            logger.warn(`app status report failed: ${err && err.message}`)));
    }

    /* ---- rendering ---- */
    /* Writes text into a component's row unless it already shows it. */
    _write(name, text) {
        if (this._written[name] !== text) {
            this._written[name] = text;
            Promise.resolve(this._components[name].setValue(0, 'Text', text, 'Text'))
                .catch((err) => logger.warn(`${name} render failed: ${err && err.message}`));
        }
    }

    /* Writes a cell unless it already holds that value: a cell of the
     * component's (row null) or of its row. */
    _writeCell(name, cell, value, type, row) {
        const key = `cell:${name}:${row == null ? '' : `${row}:`}${cell}`;
        if (this._written[key] !== value) {
            this._written[key] = value;
            const comp = this._components[name];
            Promise.resolve(row == null ? comp.setValue(cell, value, type) : comp.setValue(row, cell, value, type))
                .catch((err) => logger.warn(`${name} ${cell} failed: ${err && err.message}`));
        }
    }

    _selectedRow(name) {
        const c = this._control;
        if (name === SHOW_ON_NAME) return SHOWN_ON.indexOf(c.shownOn());
        if (name === SPEED_NAME) return SPEED_MODES.indexOf(c.speedMode());
        if (name === CP_COLOURS_NAME) return MAP_COLOURS.indexOf(c.mapColours());
        return TURN_CARD_MODES.indexOf(c.turnCard());
    }

    // ItemSelectionText is the line below the heading when the list is closed.
    _writeValueList(name, header) {
        const index = this._selectedRow(name);
        this._writeCell(name, 'HeaderText', header, 'Text');
        const selected = Math.max(index, 0);
        MAIN[name].choices.forEach((choice, row) => {
            const item = row === 0 && index < 0 ? '—' : t(choice.label);
            this._writeCell(name, 'ItemText', item, 'Text', row);
            this._writeCell(name, 'ItemSelectionText', item, 'Text', row);
        });
        this._writeCell(name, 'SelectedItem', selected, 'UInt');
    }

    // iDrive can retain a blank, focusable row when a value list shrinks.
    // Swap two fixed lists so a phone change never resizes an open list.
    _writeTurnCard() {
        const cp = this._control.hasPhoneCard();
        const active = cp ? CP_TURN_CARD_NAME : TURN_CARD_NAME;
        const hidden = cp ? TURN_CARD_NAME : CP_TURN_CARD_NAME;
        this._writeValueList(active, t('Turn card'));
        this._setEnabled(active, this._control.canSetTurnCard());
        this._setVisibleComp(active, true);
        this._setVisibleComp(hidden, false);
        if (this._focus.name === hidden) this._focus = { name: active };
    }

    /* Enables a component unless it already holds that state (the
     * value list has no setEnabled, only the property). */
    _setEnabled(name, enabled) {
        const key = `enabled:${name}`;
        if (this._written[key] !== enabled) {
            this._written[key] = enabled;
            const comp = this._components[name];
            Promise.resolve(comp.setEnabled ? comp.setEnabled(enabled) : comp.setProperty('Enabled', enabled ? 1 : 0, 'UInt'))
                .catch((err) => logger.warn(`${name} enable failed: ${err && err.message}`));
        }
    }

    /* Shows or hides a component unless it already holds that state. */
    _setVisibleComp(name, visible) {
        const key = `visible:${name}`;
        if (this._written[key] !== visible) {
            this._written[key] = visible;
            const comp = this._components[name];
            Promise.resolve(comp.setVisible ? comp.setVisible(visible) : comp.setProperty('Visible', visible ? 1 : 0, 'UInt'))
                .catch((err) => logger.warn(`${name} visibility failed: ${err && err.message}`));
        }
    }

    /* Ticks or unticks a checkbox unless it already holds that state. */
    _setSelected(name, selected) {
        const key = `selected:${name}`;
        if (this._written[key] !== selected) {
            this._written[key] = selected;
            Promise.resolve(this._components[name].setValue(0, 'eParam_RowSelected', selected, 'Bool'))
                .catch((err) => logger.warn(`${name} select failed: ${err && err.message}`));
        }
    }

    _render() {
        if (!this._state || this._shutdownPromise) {
            return;
        }
        const c = this._control;
        [[ENABLE_NAME, t('Patch')], [DISABLE_NAME, t('Remove patch')], [MAP_RESTART_NAME, t('Restart cluster map')],
            [HEAD_GENERAL_NAME, t('General')], [LOGS_NAME, t('Logs')],
            [RESTART_NAME, t('Restart head unit')]].forEach(([name, text]) => this._write(name, text));
        this._write(STATUS_NAME, c.statusText());
        this._write(MAP_NAME, c.mapText());
        const mapRestart = c.mapRestartText();
        this._write(MAP_RESTART_STATUS_NAME, mapRestart);
        this._setVisibleComp(MAP_RESTART_STATUS_NAME, mapRestart !== '');
        this._writeValueList(CP_COLOURS_NAME, t('Cluster map colours'));
        this._write(CP_SAME_VIEW_NAME, c.sameViewText());
        this._setSelected(CP_SAME_VIEW_NAME, c.sameView() === true);
        const sameViewOff = c.sameViewDroppedText();
        this._write(CP_SAME_VIEW_OFF_NAME, sameViewOff);
        this._setVisibleComp(CP_SAME_VIEW_OFF_NAME, sameViewOff !== '');
        this._write(CAPTURE_NAME, c.captureButtonText());
        this._write(CAPTURE_STATUS, c.captureText());
        [[ENABLE_NAME, c.canEnable()], [DISABLE_NAME, c.canDisable()],
            [MAP_RESTART_NAME, c.canRestartMap()], [CP_COLOURS_NAME, c.canSetCarplayView()],
            [CP_SAME_VIEW_NAME, c.canSetCarplayView()], [CAPTURE_NAME, c.canCapture()], [RESTART_NAME, c.canRestart()]]
            .forEach(([name, enabled]) => this._setEnabled(name, enabled));
        const restartText = c.restartText();
        this._setVisibleComp(RESTART_NAME, c.restartNeeded() || c.restartRequested());
        this._write(RESTART_STATUS_NAME, restartText);
        this._setVisibleComp(RESTART_STATUS_NAME, restartText !== '');
        const wifi = c.wifiText(), hint = c.wifiHint();
        this._write(WIFI_NAME, wifi);
        this._setVisibleComp(WIFI_NAME, wifi !== '');
        this._write(WIFI_HINT_NAME, hint);
        this._setVisibleComp(WIFI_HINT_NAME, hint !== '');
        const layoutsPending = c.layoutsPendingText();
        this._write(LAYOUTS_PENDING_NAME, layoutsPending);
        this._setVisibleComp(LAYOUTS_PENDING_NAME, layoutsPending !== '');
        const hide = c.hideGuidance();
        const unavailable = c.guidanceUnavailable();
        this._writeValueList(SHOW_ON_NAME, t('Show on'));
        this._setEnabled(SHOW_ON_NAME, c.canChooseShownOn());
        const profiles = this._profiles;
        this._write(PROFILE_NAME, t('Own settings for this driver'));
        this._setSelected(PROFILE_NAME, profiles.ownShown());
        this._setEnabled(PROFILE_NAME, profiles.canChooseOwn());
        const unreadable = c.ownSettings === true && profiles.unreadable();
        this._write(PROFILE_STATUS_NAME, unreadable ? t("Driver profile can't be read") : '');
        this._setVisibleComp(PROFILE_STATUS_NAME, unreadable);
        /* the turn box's hold follows the map on the cluster */
        this._setEnabled(GUIDE_NAME, hide !== null && !unavailable && c.clusterOn() !== false);
        this._write(GUIDE_NAME, t("Hide BMW's turn box"));
        this._setSelected(GUIDE_NAME, !!hide && !unavailable);
        this._writeTurnCard();
        this._write(TURN_CARD_SHOW_NAME, t('Show an example'));
        this._setVisibleComp(TURN_CARD_SHOW_NAME, c.turnCard() !== 'phone');
        this._setEnabled(TURN_CARD_SHOW_NAME, c.canShowTurnCardExample());
        const cardHint = c.turnCardHint();
        this._write(TURN_CARD_HINT_NAME, cardHint);
        this._setVisibleComp(TURN_CARD_HINT_NAME, cardHint !== '');
        this._writeValueList(SPEED_NAME, t('Speed limit sign'));
        this._setEnabled(SPEED_NAME, c.canSetSpeedMode());
        this._write(SPEED_STATUS_NAME, c.speedText(this._car.gpsText()));
        this._write(CAR_NAME, t('Show my car when there is no map'));
        this._setSelected(CAR_NAME, c.carPicture() === true);
        this._setEnabled(CAR_NAME, c.canSetCarPicture());
        this._write(VIDEO_NAME, this._car.videoButtonText());
        this._setSelected(VIDEO_NAME, this._car.videoWanted());
        this._write(VIDEO_STATUS_NAME, this._car.videoText(c.render.connected() ? c.renderStatus : null));
        this._write(VIDEO_KEY_NAME, this._car.learnButtonText());
        this._write(VIDEO_KEY_STATUS_NAME, this._car.buttonLine());
        this._renderPreview();
        this._renderLogsPreview();
    }

    _hint(name) {
        const c = this._control;
        if (name === CAR_NAME && c.carPictureFailed()) {
            return HINTS.carPicture;
        }
        if ([MAP_RESTART_NAME, GUIDE_NAME, TURN_CARD_NAME, CP_TURN_CARD_NAME, TURN_CARD_SHOW_NAME, SPEED_NAME, CAR_NAME].includes(name) && c.clusterOn() === false) {
            return HINTS.cluster;
        }
        if (name === SPEED_NAME && c.speedNoGps() && this._car.gpsHintText()) {
            return this._car.gpsHintText();
        }
        if (name === TURN_CARD_SHOW_NAME && c.turnCard() === 'off') {
            return HINTS.example;
        }
        if ((name === CP_COLOURS_NAME || name === CP_SAME_VIEW_NAME) && !c.canSetCarplayView()) {
            return HINTS.carplay;
        }
        if (name === MAP_RESTART_NAME && !c.mapPatched()) {
            return HINTS.mapPatch;
        }
        if (name === RESTART_NAME && c.mapNeedsHeadUnit()) {
            return HINTS.mapHeadUnit;
        }
        return null;
    }

    _renderPreview() {
        const { name, row } = this._focus;
        const item = MAIN[name];
        // Opening a list need not send a new focus event for its saved row.
        // The header's row (UINT_MAX) and the initial highlight share a preview.
        const choice = item.choices && (item.choices[row] || item.choices[this._selectedRow(name)]);
        const { image, text: caption } = choice || item;
        const text = this._hint(name) || caption;
        this._writeCell(PREVIEW_NAME, 'Description', t(text), 'Text', 0);
        this._writeCell(PREVIEW_NAME, 'Illustration', 'preview-' + image + '.png', 'ResourceId', 0);
    }

    _renderLogsPreview() {
        let text;
        if (this._logsFocus === CAPTURE_NAME) {
            const c = this._control;
            text = c.capturing() ? LOGS.stop : c.captureState.error ? LOGS.failed : LOGS.capture;
        } else if (this._logsFocus === LOGS_SAVE) {
            text = LOGS.save;
        } else {
            text = this._logs.url() ? LOGS.download : LOGS.hotspot;
        }
        this._writeCell(LOGS_PREVIEW, 'Description', t(text), 'Text', 0);
    }

    _renderLogs() {
        if (!this._logsState || this._shutdownPromise) {
            return;
        }
        this._write(LOGS_SAVE, t('Save logs'));
        this._write(LOGS_STATUS, this._logs.statusText());
        this._write(LOGS_URL, this._logs.urlText());
        this._setEnabled(LOGS_SAVE, this._logs.canSave());
        const rows = this._logs.rows();
        LOGS_ROW_NAMES.forEach((name, i) => {
            this._write(name, oneRow(rows[i]));
            this._setVisibleComp(name, !!rows[i]);
        });
        this._renderLogsPreview();
        this._showQr(this._logs.url());
    }

    // A code belongs to one download address. Serialise replacements because
    // the HMI can still be reading a file until its replacement is flushed.
    _showQr(url) {
        const qr = this._qr;
        if (qr.url === url) {
            return;
        }
        qr.url = url;
        qr.chain = qr.chain.then(() => this._replaceQr(url)).catch((err) => {
            if (qr.url === url) {
                qr.url = undefined;
            }
            logger.warn(`QR code failed: ${err && err.message}`);
        });
    }

    async _replaceQr(url) {
        const qr = this._qr;
        if (this._shutdownPromise || qr.url !== url) {
            return;
        }
        const rhmi = this.rhmiApplication;
        const bundle = rhmi.getResourceBundle();
        const show = async (image) => {
            await this._components[LOGS_PREVIEW].setValue(0, 'Illustration', image, 'ResourceId');
            await rhmi.flush();
        };
        // A missing hotspot or a failed registration must never leave a
        // scannable code for an expired address on the page.
        if (qr.file || !url) {
            await show('preview-logs.png');
            if (qr.file) {
                await this._retireQr(bundle, qr.file);
                qr.file = null;
            }
        }
        if (!url || this._shutdownPromise || qr.url !== url) {
            return;
        }
        const file = this._writeQr(url);
        try {
            await bundle.createResourceHandles([file]);
            if (!this._shutdownPromise && qr.url === url) {
                await show(file);
                qr.file = file;
            }
        } finally {
            if (qr.file !== file) {
                await this._retireQr(bundle, file);
            }
        }
    }

    _writeQr(url) {
        try {
            fs.mkdirSync(QR_DIR);
        } catch (err) {
            if (err.code !== 'EEXIST') {
                throw err;
            }
        }
        fs.chmodSync(QR_DIR, 0o755);
        const file = path.join(QR_DIR, `qr_${this._qr.next++}.png`);
        fs.writeFileSync(file, require('./qr.js').qrPng(url));
        fs.chmodSync(file, 0o644);
        return file;
    }

    _retireQr(bundle, file) {
        return Promise.resolve()
            .then(() => bundle.destroyResourceHandles([file]))
            .catch((err) => logger.warn(`QR handle ${file}: ${err && err.message}`))
            .then(() => {
                try {
                    fs.unlinkSync(file);
                } catch (e) {
                    /* gone already */
                }
            });
    }

    _removeStaleQr() {
        try {
            fs.readdirSync(QR_DIR).filter((n) => /^qr_\d+\.png$/.test(n))
                .forEach((n) => fs.unlinkSync(path.join(QR_DIR, n)));
        } catch (e) {
            /* no folder yet */
        }
    }

    /* ---- shutdown ---- */
    _handleShutdown(reason) {
        if (this._shutdownPromise) {
            return this._shutdownPromise;
        }
        logger.info(`robertn_waze_cluster shutdown: ${JSON.stringify(reason)}`);
        clearTimeout(this._hideTimer);
        this._control.close();
        this._control.holdRender(false);
        this._car.stop();
        this._logs.close();
        this._profiles.stop();
        this._shutdownPromise = this._qr.chain
            .then(() => this._qr.file && this._retireQr(this.rhmiApplication.getResourceBundle(), this._qr.file))
            .then(() => this.destroyBundles().catch((err) =>
                logger.info(`destroyBundles: ${err && err.message}`)))
            .then(() => process.exit(0));
        return this._shutdownPromise;
    }
}

const app = new WazeClusterApp();
app.start().catch((err) => {
    /* Stays resident so the manager can stop or restart it. */
    logger.error(`robertn_waze_cluster failed to start: ${err && err.message}`);
});
