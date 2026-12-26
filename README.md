# Spotter

A family home-gym workout log for Dan, Bonnie, and Audrey. It runs in the browser, stores everything in IndexedDB on the device, and builds to a static folder.

There is no account and no server. If the browser clears site data, the log goes with it, so export a backup after sessions that matter.

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints. Use a phone-sized window. The shipped programs are placeholders named `placeholder - replace with coach program`. Replace them from the Program tab before real training.

```bash
npm run check
npm run build
npm run preview
```

`check` typechecks and validates the placeholder programs. `preview` serves the production build, including the service worker.

## Program file

One program per person. Unknown fields are ignored. `reps` or `work_sec` is set, and the other is null.

```json
{
  "profile": "bonnie",
  "program_name": "block 1",
  "start_date": "2026-11-16",
  "sessions_before_new_program": 18,
  "days": [
    {
      "name": "day 1",
      "warmup": "optional text",
      "deload": false,
      "circuits": [
        {
          "label": "a",
          "rounds": 3,
          "rest_between_rounds_sec": 90,
          "exercises": [
            {
              "slot": "a1",
              "name": "goblet squat",
              "sets": 3,
              "reps": "8-10",
              "work_sec": null,
              "load": "12 kg",
              "unit": "kg",
              "rpe": 7,
              "tempo": "3010",
              "rest_sec": 30,
              "video_url": "https://example.com/video",
              "notes": "cues"
            }
          ]
        }
      ]
    }
  ],
  "progression_rule": "plain text"
}
```

Days rotate in order: day 1, day 2, then day 1 again. A circuit is its exercises repeated for `rounds`. After an exercise the app rests for `rest_sec`. After the last exercise of a round it rests for `rest_between_rounds_sec` instead (or `rest_sec` when that round rest is 0). Nothing rests after the final exercise. Timers start only when you tap Start.

Import from the Program tab by file or paste. The `profile` field chooses whose program it replaces. Old sessions stay in History.

## Programs from the coach

`programs/dan.json`, `programs/bonnie.json`, and `programs/audrey.json` are deployed with the site. When the phone is online, Spotter fetches each person's file. If the program name or the content has changed, that file becomes the active program and the session history stays. If the phone is offline or the fetch fails, the program already stored stays. The service worker loads `programs/` from the network and does not cache those files, so a reload cannot apply an old copy.

Bonnie can also hold a second program, `programs/bonnie-travel.json`. The first online load of that file makes Travel active on her phone. Program then shows Travel and Home. Home stays the default for Dan and Audrey, and `programs/bonnie.json` stays the Block 2 file so switching back to Home needs no new deploy. Session counts use the program name and start date, so Block 2 sessions still count after Home is active again.

Coach Bot adds a program by opening a pull request that replaces that person's JSON file. Use the same shape as Program import. The files in the repo are placeholders until that pull request lands. A manual import still works; the next successful online fetch installs the committed file if it differs.

## Backup

Data → Export backup downloads a JSON file of every profile. Import can merge (add workouts that are not already here, and keep a program that is already on the device) or replace (delete this device's log, then load the file). Confirm either one.

The app asks the browser for persistent storage. It shows the last backup date and a reminder when that is missing or older than 7 days.

## Deploy

The site is [https://dscollay.github.io/spotter/](https://dscollay.github.io/spotter/). A push to `main` runs `.github/workflows/pages.yml`: it builds with `VITE_BASE=/spotter/` and publishes `dist/` with `actions/upload-pages-artifact` and `actions/deploy-pages`. In the repository settings, Pages source is GitHub Actions.

`npm run build` without `VITE_BASE` keeps relative paths (`./`) for a host that serves the site at the domain root. To preview the Pages build locally:

```bash
VITE_BASE=/spotter/ npm run build
VITE_BASE=/spotter/ npm run preview
```

Open `http://localhost:4173/spotter/`.

Add the installed page to the home screen from iOS Safari (Share → Add to Home Screen) or Android Chrome (Install app). The service worker caches the app shell so a loaded install still opens offline. The workout log itself is in IndexedDB, not in the cache.

## Phone notes

Timer beeps stay silent until a tap unlocks audio. The first Start does that. On iPhone, Spotter plays short WAV clips through the media channel and asks iOS 16.4+ to treat the session as playback, so the beeps still sound when the Ring/Silent switch is on. After a lock screen or app switch, returning to Spotter or tapping a workout button resumes audio.

The screen stays awake through the Screen Wake Lock API while a workout is open. If the browser refuses, Spotter plays a tiny silent video as a fallback and says so when that also fails.
