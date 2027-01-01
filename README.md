# mysoccer

A 3D soccer game for the browser. Pick one of twelve national teams and play eleven-a-side against the computer, or against another person on your network or over the internet.

![Team select](docs/menu.jpg)

| | |
|---|---|
| ![Goal celebration](docs/goal.jpg) | ![Free kick](docs/free-kick.jpg) |

![Goal replay](docs/replay.jpg)

## Play

**Online:** <https://robertorenz.github.io/mysoccer/>

**On your computer:** double-click `play.bat`, or run `npm start`. Both need [Node.js](https://nodejs.org) and open <http://localhost:8123>. No install step is needed to play.

| Action | Arrow layout (default) | WASD layout | Gamepad |
|---|---|---|---|
| Run and aim | Arrow keys | W A S D | Left stick |
| Pass, or standing tackle | S | J | A |
| Shoot (hold for power), or slide tackle | D | K | B |
| Lob or cross | A | L | X |
| Through ball | W | I | Y |
| Switch defender | Q | Q | Left shoulder |
| Sprint | Shift | Shift | Right shoulder |
| Pause | Esc | Esc | Start |
| Change camera | C | C | |
| Compare upgraded and original visuals | V | V | |

Choose the layout under Settings. Pressing an arrow key in a match also switches to the arrow layout. Touch screens get an on-screen stick and buttons.

## Two players

Choose **Two players** on the menu. One player creates a match and gets a 6-character code; the other joins with it. Each picks their own team. The computer that creates the match runs it, so that player should have the better connection.

**Same network.** On one computer, start the game with `play-lan.bat` (or `npm run lan`). It shows an address such as `http://192.168.1.20:8123/`, which the other computer opens in a browser. If Windows asks, allow Node.js on private networks. Only the game's own files are readable from other computers, and nothing leaves your network. Browsers allow gamepads only on secure or localhost pages, so the second computer uses the keyboard here.

**Internet.** Both players open the game anywhere and choose Internet. [PeerJS](https://peerjs.com), a free public service, introduces the two computers, with address lookup by Google's STUN server. Play then goes directly between them, or encrypted through a PeerJS relay when a direct link isn't possible. Each player's internet address is visible to the other player and to those services. Strict office firewalls can block it.

Pausing, half-time and rematches work from either side.

## What is in it

- Twelve teams with home and away kits, their own ratings, formations and invented squads. Clashing kits are swapped automatically.
- Three levels, three match lengths, and day, evening or night light.
- Throw-ins, corners, goal kicks, free kicks with a wall, penalties, offside, fouls, yellow and red cards.
- Goal replays, celebrations, a full crowd in team colours, moving nets and synthesised sound.
- Three cameras, a radar, and automatic graphics quality.
- Emerald and lime mown stripes with sharp lines, worn turf around the boxes, warm sun, golden hour or floodlights under a twilight sky.
- A ring and chevron under your player, a dashed ring under the best pass target, a ball trail that heats up with speed, and a glow while you charge a shot.
- Turf and dust on tackles, sharp turns and hard kicks, light camera shake, and a slow-motion goal beat with confetti in the scorers' colours.

Press **V** at any time, or use Settings, to switch to the original visuals and back. It changes only the picture: the match engine never sees it. The slow-motion beat runs only after the ball is in, and not in two-player matches. If your system asks for reduced motion, shake and slow motion stay off.

## Code

Plain ES modules with no build step.

| File | Job |
|---|---|
| `js/sim.js` | Match engine: ball physics, rules, team AI, keepers, human control. No rendering. |
| `js/view.js` | Draws a match: players, ball, referee, cameras, replay |
| `js/fx.js` | The upgraded look: colour grade, shadows, markers, trail, particles, confetti, camera feel. Reads the match, never writes to it |
| `js/player-model.js` | Builds a footballer from one body, 12 heads and 12 faces, and paints the kit, name and number |
| `js/animator.js` | Blends motion clips |
| `js/stadium.js` | Pitch, goals, stands, crowd, sky, light, ball |
| `js/teams.js` | Teams, kits, flags, squads |
| `js/net.js` | Two-player protocol: snapshots from the host, controls from the guest, smooth playback |
| `js/online.js` | Room codes, same-network and internet connections, lobby |
| `js/input.js`, `js/audio.js`, `js/main.js` | Controls, sound, menus and match loop |

## Tests

```
npm test                              computer v computer: balance, stuck play, bad numbers
node tools/human-test.mjs 6 normal    matches played through the human controls
node tools/bias-test.mjs 8 plain 1    checks neither side is favoured
node tools/net-test.mjs 2 60 40       two players over a simulated slow connection (seed, lag, jitter)
```

With `npm start` running, `node tools/play-test.mjs <folder> <scenario>` drives the real game in Chrome and saves screenshots. Scenarios: `menu`, `match`, `cams`, `goal`, `sets`, `end`, `arrows`, `juice`, `phone`. `node tools/duo-test.mjs <folder> <lan|net>` plays two real browsers against each other.

`node tools/look-test.mjs <folder> <same|speed|still>` checks the visuals: that a match ends in exactly the same state with them on or off, how long frames take, and matching stills of both looks.

## Rebuilding the models

The built files are in `assets/`, so this is only needed to change them. Run `npm install`, then:

- `node tools/build-player.mjs <folder>` with the avatars listed in `HEADS` at the top of the script, from [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox). Writes `assets/player.bin` and `assets/player.json`.
- `python tools/build-textures.py <folder>` with the same avatars (needs Pillow and NumPy). Writes the faces, hair and shared kit shading in `assets/players/`.
- `node tools/build-anim.mjs <folder>` (after `build-player`) with BVH files from the [CMU motion capture set](https://github.com/una-dinosauria/cmu-mocap).

## Credits

- Player bodies, heads, faces and hair: [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), copyright Microsoft, MIT (licence in `assets/players/LICENSE.txt`). Reshaped and compressed for this game. Kits, numbers and badges are painted by this project.
- Walk, jog, run and kick motion: CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu, created with funding from NSF EIA-0196217. All other motion is keyed here.
- [three.js](https://threejs.org) and [PeerJS](https://peerjs.com), MIT. Sofia Sans and Sofia Sans Extra Condensed, SIL Open Font License.

Players, sponsors and badges are invented. The game is not connected to any federation or club.
