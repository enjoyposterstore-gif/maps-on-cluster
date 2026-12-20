// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// The HMI reports an open value list's item by its zero-based row.
// Each list follows the same order as its choices in waze_cluster_control.js.
const TURN_CARD = {
    image: 'card-top',
    text: 'See the next turn, distance and arrival time on the map during navigation.',
    choices: [
        { label: 'Off', image: 'card-off', text: "Hide the app's turn card. Directions drawn by your phone can still appear." },
        { label: 'Below the arrow', image: 'card-bottom', text: 'Place directions on one line below your position, leaving the route ahead clear.' },
        { label: 'At the top', image: 'card-top', text: 'Use two lines at the top of the map for the next turn and trip details.' }
    ]
};
const MAIN = {
    wocShowOn: {
        image: 'cluster',
        text: 'Show the phone map behind the wheel, or give the place back to BMW.',
        choices: [
            { label: 'Cluster', image: 'cluster', text: 'To see the map behind the wheel, set Central display area to Map view in the cluster settings.' },
            { label: 'Off', image: 'off', text: 'Return the cluster to BMW. You can bring the phone map back without patching again.' }
        ]
    },
    wocMapRestart: { image: 'restart', text: 'If the map does not appear, start it again. If that is not enough, your phone reconnects.' },
    wocProfile: { image: 'profile', text: 'Save whether the map shows on the cluster separately for this driver.' },
    wocGuide: { image: 'turn-box', text: "Hide BMW's turn box over the map. The app's turn card stays available." },
    wocTurnCard: TURN_CARD,
    wocTurnCardCp: Object.assign({}, TURN_CARD, {
        choices: TURN_CARD.choices.concat(
            { label: 'From map app (CarPlay)', image: 'card-carplay', text: 'Let the iPhone app draw directions on a wider map. Some apps show no turn card.' })
    }),
    wocTurnCardShow: { image: 'example', text: 'Preview a turn on the cluster for 10 seconds to check the card position.' },
    wocLogs: { image: 'logs', text: 'Save a report to help diagnose a map problem, then download it on your phone.' },
    wocSpeed: {
        image: 'speed',
        text: 'Show the speed limit over the cluster map while your map app knows it.',
        choices: [
            { label: 'Off', image: 'off', text: 'Show no speed limit sign, and leave the centre screen unread.' },
            { label: 'Automatic', image: 'speed', text: "Read the sign from the centre screen. With no map there, use the road's limit from the map data." },
            { label: 'From the centre screen', image: 'speed-screen', text: 'Reads a US sign with the words SPEED LIMIT while the map is open on the centre screen.' },
            { label: 'Drawn by Apple Maps', image: 'speed-phone', text: 'Apple Maps draws the sign on the cluster map itself. Other apps may ignore this.' },
            { label: 'From the map data', image: 'speed-map', text: "The limit of the road the car's GPS puts it on, from OpenStreetMap's California. No centre screen needed." }
        ]
    },
    wocCar: { image: 'car', text: "Put your car's picture in the middle of the cluster while no phone map is there." },
    wocVideo: { image: 'video', text: 'Show the video playing in YouTube in place of the cluster map. Only with the car in P.' },
    wocVideoKey: { image: 'video-key', text: 'Pick a steering wheel button, or two together. Press it twice to switch between the map and the video.' },
    wocEnable: { image: 'phone-patch', text: 'Restore or update the CarPlay map. Restart iDrive if prompted.' },
    wocDisable: { image: 'phone-unpatch', text: 'The CarPlay map stays off after updates until you choose Patch again.' },
    wocCpColours: {
        image: 'auto',
        text: 'Change the cluster map colours without affecting the centre screen.',
        choices: [
            { label: 'Auto', image: 'auto', text: 'Switch between light and dark as the car changes between day and night mode.' },
            { label: 'Light', image: 'day', text: 'Keep a light background on the cluster map, even at night.' },
            { label: 'Dark', image: 'night', text: 'Keep a dark background on the cluster map, even in daylight.' }
        ]
    },
    wocCpSameView: { image: 'same-view', text: 'Match Apple Maps to the centre screen when your iPhone next connects.' },
    wocRestart: { image: 'restart', text: 'Apply all pending changes. Your phone will disconnect while iDrive restarts.' }
};

const LOGS = {
    capture: 'Start capture, then reconnect your phone. Select Save logs when the problem occurs.',
    stop: 'You can stop early or wait 5 minutes. Select Save logs to include the capture.',
    save: 'Save the map logs and recent iDrive messages in one file to attach to a problem report.',
    hotspot: "Turn on the car's Wi-Fi hotspot. Connect your phone to it to download saved logs.",
    download: "Connect to the car's Wi-Fi hotspot. Scan the code or open the address to download the logs.",
    failed: 'You can still choose Save logs to report a problem without a capture.'
};

const HINTS = {
    cluster: 'To use this setting, first select Cluster under Show on.',
    example: 'Choose a position under Turn card before showing an example.',
    carplay: 'Check the CarPlay status above. These map settings need a supported patch.',
    carPicture: "The car's picture can't be read. Install Maps on cluster again in the Store.",
    mapPatch: 'The map is not patched into CarPlay yet. Check the CarPlay status below.',
    mapHeadUnit: 'The map did not start again. Your phone will disconnect while iDrive restarts.'
};

module.exports = { MAIN, LOGS, HINTS };
