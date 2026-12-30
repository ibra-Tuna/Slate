# Publish Slate on GitHub Pages

This package is for [ibra-Tuna/Slate](https://github.com/ibra-Tuna/Slate). The website lives under `website/` so the desktop app keeps its root `index.html`. No npm install is required. Anime.js 3.2.2 and Rebound 0.1.0 are bundled with their licenses in `website/vendor/`.

## First deployment

1. In [Settings → Pages](https://github.com/ibra-Tuna/Slate/settings/pages), set the publishing source to **GitHub Actions**.
2. Copy the extracted `website/` folder into the root of your Slate checkout. Merge the extracted `.github/` folder into the existing one. Keep your other workflows. The two new files are `.github/workflows/slate-website.yml` and `.github/pages/snapshot.cjs`.
3. Commit those three paths and push to `main`. If you use pull requests, merge the change to `main`.
4. Check the [Slate website run](https://github.com/ibra-Tuna/Slate/actions/workflows/slate-website.yml). Open the deployment link when it finishes. The default address is [ibra-tuna.github.io/Slate/](https://ibra-tuna.github.io/Slate/).

The workflow publishes only the contents of `website/`. If Pages already hosts a site from this repository, this workflow replaces that deployment. Keep one Pages publishing workflow active.

## Release behavior

- The browser checks the [public release feed](https://api.github.com/repos/ibra-Tuna/Slate/releases?per_page=30) on page load and every ten minutes while open. A successful check is cached for ten minutes across pages. If the service is unavailable, the page can reuse a successful check for up to one day or show the built-in links.
- The newest published release by publication date among the 30 returned entries wins, including prereleases. It needs a version tag such as `v0.6.0` or `v0.6.0-beta.1` and a fully uploaded `SlateSetup.exe`. A tag by itself or a draft does not change the download button.
- Attach `SlateSetup.exe.sha256` to the same release to show the checksum link. All version labels, release notes, and download links use the same selected release. Update the asset names in `website/releases.js` if the installer is renamed.
- Publishing or editing a release triggers a rebuild from the current `main` branch. A scheduled run at 03:23 and 15:23 UTC covers late uploads and releases created by other workflows using `GITHUB_TOKEN`. GitHub may delay scheduled runs. No website commit is needed for a normal version bump.
- Keep the repository and releases public. The build uses the public release API without secrets. If no eligible installer is available after three attempts, deployment stops to preserve the last good site. For a first deployment, publish a matching release before running the workflow.
- If the `github-pages` environment restricts release tags, release-event deployments may be blocked. The scheduled and manual runs use the default branch. Keep GitHub Actions enabled and use `main` as the default branch. Scheduled workflows may be disabled after prolonged inactivity in public repositories.
- The HTML snapshot is generated in the Actions workspace only. It includes version, release notes, installer and matching checksum availability across all pages. The desktop product and source files are untouched.
- Setup, model documentation, issues, changelog, and license links use the Slate repository. Feature descriptions and requirements are editorial content. Review them when the app changes.

## Preview and motion

Serve `website/` with any static web server. For example, from the repository root run `python -m http.server 4173 --directory website` and visit [localhost](http://localhost:4173/).

The animated dot field runs only behind the centered introduction on the homepage. Its fixed values are 28% intensity, 18 px spacing and 100% trail with idle flow enabled. WebGL 2 falls back to Canvas 2D. The renderer stops offscreen and respects reduced motion. The gallery uses paired light and dark WebP screenshots from website/assets/screens. The theme choice is stored in the browser.

Every Download button targets the Windows installer directly. The independent Installation page has setup, checksum and release information.
