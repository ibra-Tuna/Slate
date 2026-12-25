# **Audit of Slate** 

25 December 2026 · commit 2dcba7b 

## **Verdict** 

**AT RISK.** In four situations Slate destroys a user's conversation or files for good, or lets a project folder prepared by a stranger run a program without any approval. 

##### **Do this today:** 

1. Set Startup to "Restore last" and tell users of "New session" to do the same, until CODE-1 is fixed. 

2. Do not open folders in Slate that came from a stranger as an archive or a share, nor subfolders of a stranger's project, until SEC-1 is fixed. 

3. Before restoring a checkpoint, copy files that Git ignores, such as .env, to another place, until CODE-2 is fixed. 

4. Save your work with a Git commit before using Revert file, until CODE-3 is fixed. 

5. Put these four warnings into the notes of release 0.5.0. 

## **Top 5** 

1. **CODE-1** · **Critical** · Reopening a project folder can overwrite its last conversation. Load the old conversation before its tab appears, and never create an empty one under an existing number. Effort: small. 

2. **SEC-1** · **Critical** · Opening a prepared project folder runs the attacker's program. Refuse or switch off every command a project's git settings can carry, in the code that builds all git commands. Effort: medium. 

3. **CODE-2** · **Critical** · Restoring a checkpoint can overwrite or delete an ignored .env file. Leave ignored files alone in every restore, by the ignore rules of now and those of the checkpoint being restored. Effort: medium. 

4. **CODE-3** · **Critical** · Reverting a file after one hunk wipes later work. Keep noticing later changes after a hunk revert. Effort: small. 

5. **UI-1** · **High** · Approve in the Review panel also runs commands it does not show. Let the Review panel never approve a request that it does not show. Effort: small. 

**Self-hosting:** Slate already runs on the user's own computer. Only one of its nine suppliers is worth replacing: keep an own copy of the voice engine archive that each build downloads. 

## **Contents** 

Verdict Findings Top 5 What if What changed since last time Suppliers and costs What's good Data map QA Suggestions Search and marketing Not checked, and how this audit ran 

## **What changed since last time** 

This is the first audit. 

Audit of Slate 

1 / 110 

## **What's good** 

The AI cannot approve its own requests: approval is decided in the Rust core, and silence for ten minutes means no 

- All 487 unit tests, 116 browser tests and 350 of 351 Rust tests passed on a Mac. The one that failed is a fault in the test, not in Slate 

- A file is never left half written: a rebuild of the saving code was killed 25 times without damage 

- Commands started by the AI get no keys or other secrets, and Stop ends everything they started 

- Keys for cloud services stay in the system's key store, and the screen only gets the last four characters 

- With the normal start setting, tabs, conversations and drafts come back after a restart 

- Chat, agent and voice need no outside service once Ollama and the models are there 

## **QA** 

190 tests: 49 passed, 70 partly, 49 failed, 22 not tested. What failed stands under Findings. 

### **Main tasks on the screen** 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Judge an edit before<br>approving it|desktop|**failed**|The card at 1440 px showed the path but not the new text, with the built-in<br>stand-in agent, seeCODE-4|
|Stream, stop and retry a<br>reply|desktop|passed|1440x900, stand-in model: stopped with 38 characters kept, continued to<br>139, error shown with cause, Retry worked|
|Stream, stop and retry a<br>reply, 1024x700|desktop|passed|Stand-in model: stopped with 26 characters kept, continued to 127, error<br>and Retry worked|
|Regenerate an early reply|desktop|partly|New reply came, 6 messages became 2 without a question, seeCODE-47|
|Review approvals from<br>another thread|desktop|**failed**|Review did nothing, 0 cards, seeCODE-55|
|Autosave and restore last<br>session|desktop|partly|1440x900, saving stand-in kept across reloads: tab, conversation and draft<br>with é and你好came back. With "New session" the old conversation was<br>overwritten, seeCODE-1|
|Start with a slow Ollama|desktop|partly|Opens after 12.8 seconds when the model list takes 12, seeSPEED-1|
|Open, collapse, reopen and<br>restart the terminal|desktop|**failed**|Production build, stand-in shell: silent after reopening, Restart always<br>disabled. SeeCODE-14andCODE-15|
|Type in the chat while the<br>terminal is open|desktop|**failed**|Nine characters meant for the chat reached the shell. SeeCODE-16|
|Exit the shell and start a new<br>one|desktop|**failed**|Exit text shown, but the bar said "not started" and Restart was disabled.<br>SeeCODE-15|
|Close a project tab with a<br>draft|desktop|**failed**|Closed at once, draft gone. SeeCODE-18|
|Open a folder and a<br>Markdown file|desktop|passed|Tree appeared, README.md was shown formatted in the Files pane. Mock<br>backend|
|Open an old thread from<br>Settings|desktop|**failed**|Settings stayed on screen. SeeCODE-72|
|Very large change in Review|desktop|passed|A new file of 20,000 lines was drawn in 0.6 seconds, 120,050 page<br>elements|



Audit of Slate 

2 / 110 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Type a number of tool steps|desktop|**failed**|Clearing and typing 50 gave 150, and 2.5 was refused by the core's rule,<br>seeCODE-90|
|Create and switch profiles|desktop|**failed**|Sand, 16 px and slate-vision were lost on switching back, seeCODE-87|
|Download, cancel and retry a<br>model|desktop|partly|Download, cancel and a new download after cancel worked with made-up<br>data. Retry after failure did nothing, seeCODE-89|
|Verify the model folder|desktop|**failed**|Without a folder set it checks an example path and blames a full disk, see<br>CODE-86|
|Add a local server without a<br>key|desktop|**failed**|The model is offered nowhere, seeCODE-88|
|Remove a cloud provider<br>with a locked keychain|desktop|**failed**|Stand-in keychain refused; the provider vanished without a message, see<br>CODE-61|
|Command palette, notices<br>and picture viewer|desktop|passed|At 1024x700: no match is named, 5 notices keep the newest 3, zoom stops<br>at 25% and 800%, Escape closes|
|Confirm a deletion by<br>holding, clicking and letting<br>go early|desktop|partly|Early release never confirmed. A plain click does nothing and nothing<br>explains it, seeCODE-94andCODE-95|
|Open and close menus with<br>the keyboard, 1440x900|keyboard|passed|Profile menu opened with Enter, closed with Escape, focus back on its<br>button|
|Open and close menus with<br>the keyboard, 1024x700|keyboard|**failed**|With a side panel open, focus falls to the page body, seeCODE-96|
|Resize the threads panel with<br>the keyboard|keyboard|passed|End 420, Home 240, Enter back to 302 pixels, always inside the limits|
|Hints on buttons in the image<br>viewer|desktop|**failed**|The hint exists but lies behind the viewer, seeCODE-97|
|Spacing check in the running<br>app|desktop|partly|61 of 62. Title-bar padding is 0, the check expects 12 pixels, seeCODE-98|
|Install, update, cancel and<br>uninstall on Windows|desktop|not<br>tested|No Windows available; the code was followed from start to end instead.|
|Start Slate|desktop|partly|Production build, stand-in backend: ready after 224 to 386 ms in 5 runs.<br>With a slow model server up to 20.5 s, seeSPEED-1|
|Open, type and stream in a<br>chat of 2 to 2,000 messages|desktop|partly|Typing and streaming smooth; opening 2,000 messages took 3.0 s, see<br>SPEED-3|
|Review large changes|desktop|partly|100 to 40,000 lines and up to 200 files. All shown, but up to 1.8 s in the<br>median, seeSPEED-3|
|Open a large file|desktop|passed|100 to 38,000 lines, three times each, never over 0.9 s|
|Flood the terminal|desktop|partly|Up to 16 MB from a stand-in shell. Nothing crashed, but speed fell about<br>tenfold, seeSPEED-6|
|Autosave while typing and<br>after a reply|desktop|passed|One save per pause in typing, two conversation writes per reply, sizes<br>counted at the stand-in backend|
|Find and reopen an old<br>thread|desktop|partly|1440 px: opening works, also from a closed tab. All 20 say "draft", the filter<br>shows wrong hits:CODE-83,FEAT-2,UI-7|
|Open a project folder and a<br>file|desktop|partly|1440 px: works through the Files panel, README.md opened. File > Open<br>folder is dead:CODE-62|
|Use the terminal|desktop|**failed**|1440 px: typing and output work at first. Frozen after collapsing, status and<br>Restart dead:CODE-14,CODE-15. Shell was a stand-in|
|Dictate a message|desktop|partly|1440 px: the phrase was added behind typed text and not sent. Hardly any<br>sign of listening:UI-9. Microphone was a stand-in|



Audit of Slate 

3 / 110 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Restore a checkpoint|desktop|partly|1440 px: question and restore work, Undo is offered. Wrong "current" label:<br>CODE-80. The core was the project's stand-in|
|Talk in voice mode|desktop|partly|1440 px: start, error with Retry, minimize and end work. Approvals stay<br>hidden:UI-4. Stand-in|
|Find and reopen an old<br>thread|desktop|partly|1024 px: opening works, also from a closed tab. All 20 say "draft", the filter<br>shows wrong hits:CODE-83,FEAT-2,UI-7|
|Open a project folder and a<br>file|desktop|partly|1024 px: works through the Files panel, README.md opened. File > Open<br>folder is dead:CODE-62|
|Use the terminal|desktop|**failed**|1024 px: typing and output work at first. Frozen after collapsing, status and<br>Restart dead:CODE-14,CODE-15. Shell was a stand-in|
|Dictate a message|desktop|partly|1024 px: the phrase was added behind typed text and not sent. Hardly any<br>sign of listening:UI-9. Microphone was a stand-in|
|Restore a checkpoint|desktop|partly|1024 px: question and restore work, Undo is offered. Wrong "current" label:<br>CODE-80. The core was the project's stand-in|
|Talk in voice mode|desktop|partly|1024 px: start, error with Retry, minimize and end work. Approvals stay<br>hidden:UI-4. Stand-in|
|Do everything with the<br>keyboard|keyboard|partly|Folder, file, thread, menus and palette are reachable, with up to 27 Tabs. F6<br>is missing, Space fails in voice mode:UI-5,UI-6|
|Session panel and runtime<br>details|desktop|passed|1440 and 1024 px, light and dark: figures readable, nothing cut off. Values<br>came from the project's stand-in|
|Delete a thread|desktop|partly|A click on Delete does nothing and no text explains the long press:<br>CODE-94|
|Find and reopen an old<br>thread|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own line|
|Open a project folder and a<br>file|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own line|
|Use the terminal|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own line|
|Dictate a message|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own line|
|Do everything with the<br>keyboard|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own line|
|Do everything with the<br>keyboard|desktop|partly|Same run at 1440 and 1024 px, same result:UI-5,UI-6,UI-8|
|Visit all main screens|desktop|passed|1440 x 900: 27 screens and states, no script errors, no sideways scrolling|
|Visit all main screens at 1024<br>x 700|desktop|passed|Side panels become overlays; nothing cut off, no sideways scrolling|
|Approve and deny an agent<br>action|desktop|partly|Cards work with mouse and keys, simulated backend. The planned edit is<br>not shown, seeCODE-4|
|Review and revert a change|desktop|partly|Hunk reverted after holding. Approve also ran a shell call, seeUI-1and<br>UI-12|
|Start a new session with<br>Ctrl+N|keyboard|**failed**|Nothing happened, seeCODE-62. The plus button works|
|Open and close the terminal<br>with<br>`Ctrl+``|keyboard|partly|Opens with focus in the shell; after closing, focus is lost, seeUI-15|
|Tab through the start screen|keyboard|passed|About 30 stops in a sensible order, skip link first; controls show a focus ring|



Audit of Slate 

4 / 110 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Contrast in all 12 themes|desktop|**failed**|15 screens and states measured per theme; seeUI-13andUI-14|
|Very long chat|desktop|passed|2000 messages drawn in 0.8 s; 25 letters typed in 0.2 s. All messages stay<br>in the page|
|Send a message and read<br>the answer|desktop|passed|1440x900, made-up backend: answer complete, long unbroken text wraps,<br>a second question queued, stop works, two error kinds show cause and<br>Retry.|
|Approve and deny an agent<br>action|desktop|partly|1440x900: approve and deny both work, but the edit card hides the change<br>(CODE-4) and Review allows unseen actions (UI-1).|
|Pick and pull a model|desktop|passed|1440x900, made-up backend: tiny:1b downloaded with progress and<br>appeared in the list; an invalid name is not accepted.|
|Add a cloud provider key|desktop|passed|1440x900, made-up key and backend: saved, shown as saved with the last<br>four characters, model names loaded.|
|Change theme and settings|desktop|passed|1440x900: all 12 themes and nine sections opened, largest font and density<br>too, no sideways scrolling.|
|Review and revert a change|desktop|partly|1440x900: one hunk and all changes reverted, but a normal click on Revert<br>hunk does nothing, seeCODE-94.|
|Send a message and read<br>the answer|desktop|passed|1024x700, made-up backend: answer complete, long unbroken text wraps,<br>a second question queued, stop works, two error kinds show cause and<br>Retry.|
|Approve and deny an agent<br>action|desktop|partly|1024x700: approve and deny both work, but the edit card hides the change<br>(CODE-4) and Review allows unseen actions (UI-1).|
|Pick and pull a model|desktop|passed|1024x700, made-up backend: tiny:1b downloaded with progress and<br>appeared in the list; an invalid name is not accepted.|
|Add a cloud provider key|desktop|passed|1024x700, made-up key and backend: saved, shown as saved with the last<br>four characters, model names loaded. Save bar covers a field,UI-23.|
|Change theme and settings|desktop|passed|1024x700: all 12 themes and nine sections opened, largest font and density<br>too, no sideways scrolling.|
|Review and revert a change|desktop|partly|1024x700: one hunk and all changes reverted, but a normal click on Revert<br>hunk does nothing, seeCODE-94.|
|Open a project folder and a<br>file|desktop|passed|Both sizes, made-up folder: package.json opened with line numbers in the<br>side panel.|
|Do everything with the<br>keyboard|keyboard|partly|Focus is visible and in order, approvals and reverts work. The model list<br>ignores arrow keys (UI-21); a covered card can be approved (UI-19).|
|Use the terminal|desktop|not<br>tested|The panel opens and closes, but there is no real shell behind the made-up<br>backend.|
|Send a message and read<br>the answer|desktop|passed|1440x900 and 1024x700: reply with list and code came in full. Practice<br>backend, no real model|
|Approve and deny an agent<br>action|desktop|partly|Both work on the cards. The edit is not shown, and Review approves<br>unseen commands, seeUI-1andCODE-4|
|Approve and deny an agent<br>action|keyboard|partly|Ctrl+Shift+A, then Enter or Esc works. Esc from the message box stops the<br>run, seeUI-25|
|Stop a run with open<br>approvals|desktop|**failed**|It stops, but the list says done and the rows still say Needs approval, see<br>CODE-105|
|Review a change|desktop|partly|The diff opens at both sizes. Approve does more than it says, seeUI-1.<br>Revert was not clicked|
|Open a project folder and a<br>file|desktop|partly|Works from the Files pane at both sizes. The File menu entry is dead, see<br>CODE-62|



Audit of Slate 

5 / 110 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Start with a suggested<br>prompt and no folder|desktop|**failed**|The text is filled in, but nothing says a folder is missing, seeUI-26|
|Change theme and settings|desktop|passed|All nine sections opened at 1024x700 without sideways scrolling; the light<br>theme was applied on the main screens at 1440x900|
|Add a cloud provider key|desktop|not<br>tested|The form opens and is clear, but saving a key was not completed here|
|Open the command palette<br>over a side panel|keyboard|partly|3 of 3 at 1440 px, 0 of 3 at 1024 px, seeUI-27|
|Use the terminal|desktop|not<br>tested|The panel opens and asks for a folder first. A real shell is not available in<br>the practice version|
|Open and look at the voice<br>stage|desktop|passed|Opens with Ctrl+M at both sizes and says what the keys do. Speaking was<br>not tried: no microphone or speech model here|
|Read the README and<br>decide to install|desktop|partly|Purpose and download are clear at once. Needed hardware and model are<br>missing, seePROM-1. Rendered locally, badges as stand-ins|
|Approve from the Review<br>panel|desktop|**failed**|One click also allowed a command that was not shown, seeUI-1|
|Reject the last turn|desktop|**failed**|All three changes were undone instead of one, seeUI-2|
|Close a tab and reopen its<br>thread|keyboard|**failed**|Draft lost, thread moved to another tab, seeFEAT-2andCODE-60|
|Delete a thread|desktop|partly|A normal click does nothing, seeCODE-94|
|Edit a message and send it<br>again|keyboard|partly|Works, but ignores the chosen send key, seeCODE-57|
|Change agent settings|desktop|partly|Step limit became 150, seeCODE-90. The page fits at 1024x700|
|Use voice mode|keyboard|partly|Space and Tab misbehave, seeUI-6. No real microphone|
|First start without models|desktop|**failed**|Points to a script that is not installed, seeCODE-53|
|Approve a waiting edit from<br>Review|desktop|**failed**|1440x900 and 1024x700: one click also approved a waiting command, see<br>UI-1|
|Judge and approve an edit in<br>the chat|desktop|partly|The edit goes through, but the card does not show it, seeCODE-4. At<br>1024x700 the buttons start hidden, seeUI-19|
|Deny one action with Esc|keyboard|**failed**|From the message box, Esc stopped the whole run, seeUI-25|
|Start a new session or open<br>a folder from the menu|keyboard|**failed**|Six commands say "Coming soon", Ctrl+N does nothing, seeCODE-62|
|Use a suggestion without a<br>folder|desktop|partly|A reply came without any file being read or a warning, seeUI-26. The<br>model was a stand-in|
|Revert one hunk|desktop|partly|1440x900 and 1024x700: a normal click does nothing, seeCODE-94. The<br>held revert itself was not finished here|
|Pull a model with an invalid<br>name|desktop|**failed**|Refused without a reason, seeUI-35|
|Find a setting by searching|desktop|partly|"shell" is found, but after seven unrelated rows, seeUI-36|
|Read the shortcuts list|keyboard|**failed**|The lower half cannot be reached, seeUI-39|
|Send a message and read<br>the answer|desktop|partly|1440x900: replies arrive, Stop keeps the draft, errors offer Retry. Four of<br>eight replies stayed out of view,UI-3. Answers from a stand-in|
|Send a message and read<br>the answer|desktop|partly|1024x700: same, four of eight replies up to 842 px below the visible part,<br>UI-3. Answers from a stand-in|



Audit of Slate 

6 / 110 

|**What**|**On**|**Result**|**Seen**|
|---|---|---|---|
|Send a message and read<br>the answer|keyboard|passed|Tab reaches all controls in a sensible order, Enter sends, a double click on<br>Send sends once|
|Approve and deny an agent<br>action|desktop|partly|1440x900: approve and deny on the cards work. Edit not shown,CODE-4;<br>Review panel approves unseen commands,UI-1. Stand-in agent|
|Approve and deny an agent<br>action|desktop|partly|1024x700: same. The first card is partly hidden until Review is pressed.<br>UI-1,CODE-4|
|Approve and deny an agent<br>action|keyboard|partly|Ctrl+Shift+A, Enter and Escape work, but the focus is lost after each<br>decision,UI-40|
|Pick and pull a model|desktop|partly|1440x900: download, progress, two kinds of failure and the delete question<br>work. No guidance for the first model,CODE-53. Stand-in Ollama|
|Pick and pull a model|desktop|partly|1024x700: same. A second download is silently ignored,CODE-89|
|Add a cloud provider key|desktop|partly|1440x900: key saved, only its end shown, two cloud models appear in the<br>picker. About still says nothing leaves,DATA-2. Stand-in keychain|
|Add a cloud provider key|desktop|partly|1024x700: key saved, but the button bar covers the model list,UI-41|
|Change theme and settings|desktop|partly|1440x900: all nine sections opened, eleven theme changes applied at<br>once. Permission texts are wrong,CODE-49|
|Change theme and settings|desktop|partly|1024x700: all nine sections fit without sideways scrolling. Permission texts<br>are wrong,CODE-49|
|Review and revert a change|desktop|**failed**|1440x900: reverting one change works. Reject on "Last turn" undid both<br>turns,UI-2|
|Review and revert a change|desktop|**failed**|1024x700: same result, 2 of 2 edits gone instead of 1,UI-2|
|Review and revert a change|keyboard|passed|Holding Enter for 0.65 seconds reverted one change and closed the<br>question|
|Send a message and read<br>the answer|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Approve and deny an agent<br>action|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Pick and pull a model|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Add a cloud provider key|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Change theme and settings|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Review and revert a change|phone|not<br>tested|Does not apply: a desktop program whose smallest window is 1024x700.<br>That size has its own desktop line|
|Preview files|desktop|passed|Both sizes: Markdown, code, a 20,000-line log (says 500 are shown) and a<br>binary file (says not shown)|
|Window at 200% zoom|desktop|passed|Half the size (720x450 and 512x350): no sideways scrolling, message field<br>and Stop stay reachable|



### **Tried without a screen, with edge cases** 

|**What**|**Result**|**Seen**|
|---|---|---|
|Attach a file and ask about it|**failed**|Only the file name reached the stand-in model, seeFEAT-1|
|Mention a file with @|**failed**|The list of mentioned files was empty in the request, seeFEAT-1|
|Continue after the step limit|**failed**|25 finished edits were missing from the second request, seeCODE-5|



Audit of Slate 

7 / 110 

|**What**|**Result**|**Seen**|
|---|---|---|
|Voice conversation with<br>speakers|partly|Replies fed back as transcripts were sent as new messages, seeCODE-11. No real<br>microphone or speaker|
|Save and restore the<br>workspace after a crash|partly|Rebuilt saving code, killed 25 times: no damaged file. A half-written file was moved<br>aside. A briefly unreadable file lost all tabs:CODE-8. The real program was not run.|
|Create and restore a<br>checkpoint|**failed**|Same commands with real Git: normal round trip and Undo worked, but an ignored<br>.env was overwritten and then deleted:CODE-2. See alsoCODE-19andCODE-20.|
|Revert one hunk|partly|Rebuilt logic reverted one hunk correctly. Reverting the whole file afterwards erased<br>hand-written work:CODE-3. The real program was not run.|
|Stream a cloud model's<br>answer|partly|Rebuilt reader, stand-in provider: normal answers with accents arrived complete. Cut-<br>off answers looked finished:CODE-12. No real provider was used.|
|Voice session from<br>microphone to text|partly|Start, hold, release and stop send the right calls in the mock app. A re-created speech<br>cutter loses speech on release (CODE-10). Real microphone and models not run.|
|Dictation with push-to-talk on|**failed**|Button shows active, session is muted at once, no text can arrive (CODE-32).|
|Install, upgrade and uninstall<br>on Windows|not<br>tested|No Windows here. The code was followed from start to end; cancel, uninstall and<br>folder choice have problems.|
|Stream, stop and retry a reply|passed|Stop kept 'Hello', Continue gave 'Hello world', a failed retry was replaced by the next,<br>2 versions kept|
|Agent run fails or reaches its<br>limit|**failed**|Cause lost, and 'Continue anyway' starts over, seeCODE-46andCODE-5. Core<br>replaced by a stand-in|
|Attach a file and ask about it|**failed**|Only the file name was sent, seeFEAT-1|
|Image question, then a text<br>question in a project|partly|Request for the second turn still carries the image; refusal followed in the Rust code<br>only, seeCODE-6|
|Pick files with @ in a project<br>of 200 folders|**failed**|119 of 200 files listed, seeCODE-52|
|Autosave and restore last<br>session|partly|Drafts and tabs saved. Failed saves hidden (SURV-1), running reply (SURV-2) and<br>waiting message (CODE-63) not saved|
|Change settings that Rust<br>refuses|**failed**|Three changes, none saved, no message shown. SeeCODE-7. Rust was a stand-in<br>with the same rule|
|Review and undo only the last<br>turn|**failed**|Dialog said 1 file, the command covered the whole conversation. SeeUI-2|
|Approve a list of file edits|**failed**|Also allowed a waiting shell command that was not shown. SeeUI-1|
|Restore a checkpoint with<br>uncommitted files|partly|Git commands replayed: old state came back, but files that the dialog promises to<br>spare were changed and deleted. SeeSURV-3|
|Change settings with the<br>core's own save rules|**failed**|Core rules rebuilt as a stand-in. Normal changes saved; after switching remote off, 3 of<br>3 saves were refused silently, seeCODE-7|
|Two confirmations at the<br>same moment|passed|The first was answered no, only the second yes; nothing stayed open|
|Import local models, with a<br>stand-in for Ollama|partly|Names with spaces and & work. Two models cannot be had, a broken checksum list is<br>ignored, seeCODE-101andCODE-102|
|Check that a computer is<br>ready for Slate|**failed**|Reports two optional models as errors, seeCODE-101|
|Secret scanner against<br>planted secrets|not<br>tested|The trial was refused on this computer, so the scanner was only read, seeCODE-100|
|Agent edits a file after<br>approval|partly|Matching rule rebuilt in Python: two-line edits fail in Windows files. Rust itself not run.<br>SeeCODE-13andCODE-4|



Audit of Slate 

8 / 110 

|**What**|**Result**|**Seen**|
|---|---|---|
|Agent runs a shell command|not<br>tested|Only read: needs Rust, and the main questions need Windows. SeeCODE-106|
|Send a picture, then a text<br>message, in a project|**failed**|Real chat code, backend a stand-in: the second request still carried the picture. The<br>refusal itself was read in Rust. SeeCODE-6|
|Mention a file with @|**failed**|Real chat code, backend a stand-in: the list of mentioned files was empty. SeeFEAT-1|
|Stop while a file is being<br>written|**failed**|Real chat code, backend a stand-in: step stayed "running", late change ignored. See<br>CODE-105|
|Many large tool results in one<br>task|partly|Calculated only: at 32,768 two results of full size fit, the third does not. SeeAI-1|
|Automatic checkpoint in a<br>large folder|not<br>tested|Timings with Git were mostly start-up noise of the closed test box and gave no usable<br>answer|
|Work in the terminal|not<br>tested|No real shell here. Only the letter widths were measured, seeCODE-73|



### **The project's own tests** 

|**What**|**Result**|**Seen**|
|---|---|---|
|Voice screen tests|passed|28 of 28 tests in 5 files passed.|
|Type check (npm run typecheck)|passed|No errors|
|Unit tests (npm test)|passed|487 of 487 in 63 files, 22 seconds. None covers a failed save or reopening a folder<br>after "New session"|
|Build (npm run build)|passed|Built without errors|
|Design values (check:tokens)|passed|59 style files, 12 themes|
|Icons (check:icons)|passed|137 static, 117 animated|
|Download size (check:size)|passed|First script 239.5 KB compressed. Needs a build first, otherwise it stops with a<br>clear message|
|Secrets (check:secrets)|passed|No secret found in the files|
|Command list against Rust<br>(check-bindings)|passed|65 commands. Only the second half ran; the Rust half needs cargo|
|Browser tests in Chromium (npm<br>run test:e2e)|passed|116 passed, 13 skipped (picture gallery), 0 failed, on another port, against the<br>project's made-up backend|
|Browser tests in WebKit|not<br>tested|No WebKit browser here|
|Rust and installer tests (cargo<br>test)|partly|Core tests on a Mac: 350 passed, 1 skipped, 1 failed through a fault in the test, see<br>CODE-69. The setup program needs Windows|
|Two tabs answering History out<br>of order|passed|The project's own test: the late answer of the first tab was ignored|
|Tests of these seven folders|passed|55 of 55 in 10 files, run on a copy with the terminal repairs. None covers the<br>terminal view|
|The project's own tests for these<br>parts|passed|150 of 150 in 12 files. None covers a refused save, switching back to a profile, or<br>names with :latest|
|Tests of the shared building<br>blocks, design files and scripts|passed|97 of 97 in 15 files. None covers a plain click on a hold button|
|Colour, icon, secret and<br>connection checks of the project|passed|59 style files, 12 themes, 137 static and 117 animated icons, 65 commands: all ok.<br>The secret check ran on the project as it is|



Audit of Slate 

9 / 110 

|**What**|**Result**|**Seen**|
|---|---|---|
|Release and test workflows on<br>GitHub|not<br>tested|They run only on GitHub; followed line by line|
|Open outside links with hostile<br>addresses|passed|Twelve addresses against the real rule: only http, https and mailto were let through.|
|File links that try to leave the<br>project folder|passed|Fourteen links against the real function: parent folders, drives, network paths and<br>encoded forms gave no outside path.|
|Secret check with made-up keys|**failed**|The full check reported one of seven made-up keys, the commit check six of<br>seven; seeCODE-100.|
|Automatic accessibility check of<br>seven screens|partly|1440 px, light and dark: no missing names. Weak text only on the chat's faded<br>message buttons,UI-13. Small remarks on heading order, page regions and the<br>scrolling shortcut list|
|Read the status in all twelve<br>themes|partly|Eight dark themes pass, four light ones fail, seeUI-30|
|Contrast in all twelve themes|**failed**|Message buttons 1.69 to 1.94, small grey text from 3.98, seeUI-13andUI-14|



## **Search and marketing** 

What is wrong here also stands under Findings where it does harm. The full texts are in the folder skills beside this report. 

### **Search engines (SEO)** 

The README can be read and followed by search engines. Its main heading leaves out name and category, and the linked status documents are out of date, see PROM-2. 

|**What**|**Result**|**Seen**|
|---|---|---|
|Text there without scripts|holds|The README is plain Markdown; name, purpose and download are in the<br>first paragraph|
|One main heading, sections in order|holds|One main heading, eight sections below it|
|Main heading names product and<br>category|does not<br>hold|"Code with your own models. Keep everything on your machine." No<br>Slate, agent or Ollama|
|Category in the first 100 words|holds|"local-first AI coding workspace for Windows", with Ollama and agent|
|Pictures described|holds|Banner, screenshot and three badges have a description|
|Internal links|holds|Every linked file in README and docs exists|
|Important pages easy to reach|partly|The screenshot gallery is not linked from the README|
|Content up to date|does not<br>hold|PLAN and ROADMAP describe an older state, seePROM-2|
|Maker and license visible|partly|MIT and "Ibra"; no way to make contact besides issues|
|Repository description, topics,<br>preview picture|not looked<br>at|They are set on GitHub. A 1280x640 picture lies ready in assets/banner|



|**Where**|**Now**|**Better**|
|---|---|---|
|README, main heading|Code with your own models.<br>Keep everything on your<br>machine.|Slate: a local AI coding agent for Windows and Ollama|



Audit of Slate 

10 / 110 

|**Where**|**Now**|**Better**|
|---|---|---|
|GitHub description (current|Not looked at|Free, open-source AI coding agent for Windows. Runs on|
|text not looked at)||your Ollama models and asks before it edits files or runs<br>commands.|
|docs/SETUP.md, title|Setting up Slate on Windows|Build Slate from source on Windows|



In this order: 

1. Bring PLAN, ROADMAP and LOCAL_MODELS in line with 0.5.0 

2. Put name and category in the main heading 

3. Check that description, topics and preview picture are set on GitHub 

Not looked at: 

Rankings, visits and indexing, because that needs outside tools 

Loading speed and page code, which GitHub decides 

### **AI search (GEO)** 

An assistant can say what Slate is and for which system. It finds no clear answer on price, graphics card or size, and it can quote outdated documents. See PROM-2 and PROM-1. 

|**What**|**Result**|**Seen**|
|---|---|---|
|Text there without scripts|holds|Everything on the README is text|
|AI crawlers let in|not looked<br>at|GitHub decides this, not the project|
|What it is, in a passage that stands<br>alone|holds|"Slate is a local-first AI coding workspace for Windows"|
|For whom|partly|Developers are implied, never named|
|Price in one passage|does not<br>hold|The README never says that it is free; only the MIT license hints at it|
|What you need, in one passage|does not<br>hold|The graphics card is missing, seePROM-1|
|Time and size|does not<br>hold|No download size, model size or setup time in the README|
|Numbers with a source|partly|PERF.md has dated measurements with the computer named; the README<br>has none|
|Named maker|partly|Only "Ibra" in the license line|
|Same facts on every page|does not<br>hold|Voice, Ollama testing and Model folder contradict each other, seePROM-2|
|Questions and answers|does not<br>hold|None|
|Comparisons|partly|A detailed OpenCode table, written for the project's own developers|
|Step by step|partly|Three install steps, but no first task and no model name, seePROM-7|
|Structured data|not looked<br>at|GitHub builds the page; the project cannot add any|



|**Where**|**Now**|**Better**|
|---|---|---|
|README, facts|Missing|Slate is free and open source (MIT). It runs on Windows 10 and 11 and needs Ollama 0.9.0 or|
|block (new)||newer and a graphics card that Ollama can use. The setup file for 0.5.0 is about 63 MB.|



Audit of Slate 

11 / 110 

Questions to put to ChatGPT, Gemini, Perplexity and Claude, to see whether they name you: 

- What is a free AI coding agent with a window of its own for Ollama on Windows? 

- Which local coding agents ask before they edit files or run commands? 

- Is there an open-source alternative to OpenCode with a desktop app on Windows? 

- Does the Slate AI coding workspace work without a graphics card? 

- Can the Slate AI coding workspace use OpenAI or Anthropic models for its agent? 

- Does the Slate AI coding workspace send my code to the internet? 

- Is the Slate AI coding workspace for Windows free? 

In this order: 

1. Add the facts block and five questions with answers 

2. Remove the contradictions between the documents 

3. Ask the questions above in three assistants, three times each, and note what is wrong 

Not looked at: 

What assistants say today: they were not asked 

### **Turning visitors into buyers** 

The offer is clear within seconds and the download is one click away. What a visitor needs to know before downloading is missing: graphics card, cloud limits, unsigned file. See PROM-1 to #5. 

|**What**|**Result**|**Seen**|
|---|---|---|
|What is it, within five seconds|holds|"local-first AI coding workspace for Windows" under the heading|
|What do I get|holds|Chat, an agent, and approval of changes, in one sentence|
|Where do I act|holds|One bold download link, 531 px from the top at 1440 px wide|
|One main action|holds|Download is bold, the two others are plain links|
|Second link leads to the next step|does not hold|"Get started" opens the build guide, seePROM-4|
|Picture shows the product at work|does not hold|An empty start screen|
|Will it work on my computer|does not hold|Graphics card not mentioned, seePROM-1|
|Limits told before the download|partly|Two missing features are named; the cloud limit is not, seePROM-5|
|Is it safe to run|does not hold|Nothing about the missing signature, seeSEC-5|
|Proof|partly|A test badge and MIT license; measured speed is hidden in PERF.md|
|Why this and not another tool|does not hold|No sentence on it; the OpenCode table is for developers of Slate|
|Length and order|partly|842 words; the install steps come after about 2,400 px|
|Readable at 1024 px|holds|No sideways scrolling in a GitHub-like rendering|



|**Where**|**Now**|**Better**|
|---|---|---|
|Second link under the heading|Get started|Install in three steps|
|Main picture|docs/screenshots/01-empty-state.png|A new picture of an approval card with a real change|



##### In this order: 

1. Add a "Before you download" block: Windows, graphics card, sizes, unsigned file 

2. Point "Get started" to the install steps 

3. Replace the empty picture 

Audit of Slate 

12 / 110 

##### 4. Then try: picture of the approval card against picture of the change review 

Not looked at: 

##### Visits and downloads, because no numbers were available 

### **Better texts** 

The voice is factual and worth keeping. The lines below are too dense, too absolute, or leave out what a user needs. The facts come from the project's own documents and code. 

|**Where**|**Now**|**Better**|
|---|---|---|
|README, first<br>paragraph|Chat with Ollama models, let an agent read,<br>edit, and run your project, and approve every<br>change before it lands. Cloud models are opt-<br>in.|Chat with Ollama models and let an agent work in your<br>project. Slate asks before it edits a file or runs a command,<br>unless you allow that for the session. Cloud models are<br>optional and chat only for now.|
|README, An<br>agent that asks<br>first|with Allow / Deny / Always on anything that<br>touches your project, plus step limits, loop<br>detection and directed tool-call fallback|You approve or deny each edit and command, or allow it for<br>the session. Step limits and loop detection stop a run that<br>gets stuck.|
|README, Local<br>by default|Assign chat, router, tool and vision roles and<br>let the deterministic local router pick the<br>model.|Use one model for everything, or give chat, tools and images<br>a model each. Slate picks the right one for every request.|
|README,<br>telemetry row|Truthful runtime telemetry: [...] no invented<br>VRAM figures|See where your model runs: graphics card name, free<br>memory, and whether the model fits or spills into slower<br>system memory.|
|README, cloud<br>row|keys stay in the OS keychain and are proxied<br>by the Rust core|Your key stays in the Windows Credential Manager. Chat only<br>for now: the agent needs a local model.|
|README, voice<br>row|Parakeet Ultra ONNX speech-to-text and<br>Chatterbox Nano v2 ONNX text-to-speech<br>through Rust ort/DirectML [...]|Dictate a message or talk to your model. Speech runs on your<br>own computer. The two voice models are a separate<br>download.|
|README,<br>terminal row|Real PTY terminal|Built-in terminal|
|README, install<br>step 2|The branded setup checks for WebView2 and<br>Ollama, lets you choose the install folder,<br>installs per-user, and registers a clean<br>uninstaller.|The setup checks for WebView2 and Ollama and installs for<br>your user account only. You can remove Slate again in<br>Windows Settings.|
|README,<br>themes row|Single universal font and twelve themes|Twelve themes|



In this order: 

1. Change the first paragraph and the cloud row first: they set wrong expectations 

2. Move engine and file names from the README to SETUP.md 

Not looked at: 

Texts inside the app, which are not part of the public pages 

### **Marketing** 

Not run: it is not meant to make money. 

Audit of Slate 

13 / 110 

## **Findings** 

216 open: 4 Critical, 12 High, 104 Medium, 96 Low. 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|CODE-1|**Critical**|Reopening a project folder can overwrite its last conversation|small|new|
|CODE-3|**Critical**|Reverting a file after one hunk wipes later work|small|new|
|SEC-1|**Critical**|Opening a prepared project folder runs the attacker's program|medium|new|
|CODE-2|**Critical**|Restoring a checkpoint can overwrite or delete an ignored .env file|medium|new|
|UI-1|**High**|Approve in the Review panel also runs commands it does not show|small|new|
|CODE-9|**High**|One display error empties the whole window|small|new|
|CODE-13|**High**|Edits of several lines fail in files with Windows line endings|small|new|
|CODE-14|**High**|The terminal goes silent after it is collapsed and opened again|small|new|
|CODE-16|**High**|With the terminal open, typing jumps from the chat into the shell|small|new|
|CODE-4|**High**|The approval card does not show what an edit will change|medium|new|
|FEAT-1|**High**|Attached files and @file mentions never reach the model|medium|new|
|SEC-4|**High**|One malformed reply blanks Slate, also after every restart|medium|new|
|SURV-1|**High**|When saving fails, nobody is told and work is lost|medium|new|
|CODE-18|**High**|Closing a project tab makes its restore points and undo list unreachable|medium|new|
|CODE-17|**High**, unconfirmed|The terminal may stay blank on Windows: it never answers the system|small|new|
|AI-1|**High**, unconfirmed|In longer agent runs the AI can forget the task itself|medium|new|
|SEC-2|**Medium**|Hidden instructions in a file take effect one message later|small|new|
|CODE-6|**Medium**|One image makes later messages in a project chat fail|small|new|
|CODE-7|**Medium**|One refused setting silently stops all settings from being saved|small|new|
|CODE-8|**Medium**|A briefly locked file at startup can erase open projects and drafts|small|new|
|CODE-15|**Medium**|Terminal always says "not started"; Clear and Restart never work|small|new|
|UI-3|**Medium**|New questions and answers often appear below the visible part of the<br>chat|small|new|
|CODE-22|**Medium**|The agent edits without a restore point when the checkpoint fails|small|new|
|CODE-23|**Medium**|Checkpoints silently leave out large files and nested projects|small|new|
|CODE-25|**Medium**|A damaged undo list is erased by the next agent edit|small|new|
|CODE-27|**Medium**|A reverted hunk still looks active|small|new|
|CODE-32|**Medium**|Dictation hears nothing when push-to-talk is switched on|small|new|
|CODE-35|**Medium**|Pressing Cancel during an update removes your existing Slate|small|new|
|CODE-37|**Medium**|Choosing an existing folder installs Slate straight into it|small|new|
|CODE-38|**Medium**|Dictation refuses to start without the speaking voice model|small|new|
|CODE-46|**Medium**|Agent failures only say 'Something went wrong'|small|new|
|CODE-48|**Medium**|The skills menu has no feature behind it|small|new|
|CODE-49|**Medium**|'Session' approval for project commands has no effect|small|new|



Audit of Slate 

14 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|CODE-51|**Medium**|Types and tags in angle brackets vanish from answers|small|new|
|CODE-53|**Medium**|First-run help names a script the installed app lacks|small|new|
|CODE-60|**Medium**|Closing a project tab deletes the unsent text and stops the agent|small|new|
|CODE-61|**Medium**|Removing a cloud provider can leave its key behind unnoticed|small|new|
|CODE-62|**Medium**|"New session" and "Open folder" are switched off in the menus|small|new|
|SPEED-1|**Medium**|Slate stays locked at startup until the model server answers|small|new|
|CODE-71|**Medium**|One line of text can freeze the whole app through the terminal|small|new|
|CODE-72|**Medium**|Clicking a thread while Settings or Models is open does nothing visible|small|new|
|CODE-73|**Medium**|The terminal uses only 60% of its width|small|new|
|CODE-74|**Medium**|Japanese, Chinese and emoji cannot be typed into the terminal|small|new|
|CODE-75|**Medium**|Pasting several lines into the terminal runs them all at once|small|new|
|CODE-77|**Medium**|A suggestion button erases the message being typed|small|new|
|CODE-80|**Medium**|The "current" mark in History points at the wrong checkpoint|small|new|
|CODE-83|**Medium**|Every thread from an earlier session is labelled "draft"|small|new|
|CODE-87|**Medium**|Switching profiles throws away your own look and default model|small|new|
|CODE-94|**Medium**|Delete buttons ignore a normal click and never say why|small|new|
|CODE-98|**Medium**|Tests for approvals, files, history and settings never run automatically|small|new|
|CODE-99|**Medium**|A release is published without running the app's own tests|small|new|
|CODE-100|**Medium**|The guard against leaked keys skips key files|small|new|
|CODE-105|**Medium**|After Stop, a finished edit stays hidden and steps look "Running"|small|new|
|DATA-2|**Medium**|Slate says nothing leaves the computer while a cloud model is chosen|small|new|
|PROM-4|**Medium**|"Get started" leads to building from source, not using the app|small|new|
|PROM-5|**Medium**|The README hides that cloud models cannot use the agent|small|new|
|PROM-6|**Medium**|Voice is promised, but nobody is told where to get its models|small|new|
|HAND-1|**Medium**|Parts of the project exist only on the owner's computer|small|new|
|SEC-6|**Medium**|Many password files are read without asking|small|new|
|SEC-14|**Medium**|Hidden characters can disguise commands and file names on approval<br>cards|small|new|
|SEC-15|**Medium**|Links in replies hide where they really lead|small|new|
|SEC-20|**Medium**|An allowlisted command also approves any extra options|small|new|
|SURV-5|**Medium**|Users never hear about a new version|small|new|
|UI-6|**Medium**|In voice mode the Space key does not press the selected button|small|new|
|UI-12|**Medium**|Review says "Approved · applying 1 file" when nothing is applied|small|new|
|UI-13|**Medium**|Copy, Edit, Retry and rating buttons are nearly invisible at rest|small|new|
|UI-19|**Medium**|At small window sizes an approval can be given unseen|small|new|
|UI-20|**Medium**|After a decision the transcript no longer says which command ran|small|new|
|UI-21|**Medium**|Arrow keys do not work in the model list|small|new|
|UI-25|**Medium**|The Esc key shown for Deny stops the whole run instead|small|new|



Audit of Slate 

15 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|UI-26|**Medium**|Starter prompts ask about a project when none is open|small|new|
|UI-34|**Medium**|Reverting one change is final, reverting all is not|small|new|
|UI-2|**Medium**|Reject on "Last turn" undoes the whole session|medium|new|
|CODE-5|**Medium**|'Continue anyway' deletes the agent's work log and starts over|medium|new|
|SURV-2|**Medium**|A crash during an answer loses it and saves an empty reply|medium|new|
|CODE-10|**Medium**|Letting go of the talk button throws away your words|medium|new|
|CODE-12|**Medium**|Cut-off cloud answers look complete|medium|new|
|SURV-3|**Medium**|Restoring a checkpoint removes new files the dialog promises to leave|medium|new|
|CODE-19|**Medium**|Restoring in a subfolder also changes files outside it|medium|new|
|CODE-20|**Medium**|Slate says nothing changed after a half-finished restore or revert|medium|new|
|CODE-21|**Medium**|Reverting a hunk of an older edit blocks Revert all|medium|new|
|CODE-24|**Medium**|Restore breaks images kept in Git LFS and changes line endings|medium|new|
|CODE-26|**Medium**|Older messages are left out of long cloud chats without notice|medium|new|
|CODE-28|**Medium**|Old checkpoints and snapshots are never deleted|medium|new|
|CODE-33|**Medium**|Interrupt and mute stop working while Slate is speaking|medium|new|
|CODE-34|**Medium**|Long spoken sentences lose their beginning|medium|new|
|CODE-47|**Medium**|'Regenerate' on an old reply deletes all later turns unasked|medium|new|
|CODE-50|**Medium**|Continuing a stopped agent reply drops its tools and findings|medium|new|
|CODE-52|**Medium**|The @ list silently misses files in larger projects|medium|new|
|CODE-70|**Medium**|Review counts edits as files, and older edits cannot be reverted alone|medium|new|
|CODE-76|**Medium**|An open file preview keeps showing the old text after an edit|medium|new|
|CODE-78|**Medium**|The unit tests check different code than the one shipped|medium|new|
|CODE-86|**Medium**|"Use default path" saves a folder that exists on nobody's computer|medium|new|
|CODE-88|**Medium**|Local servers without a key cannot be used, though the guide promises<br>it|medium|new|
|CODE-107|**Medium**|"Always" permissions cannot be seen or taken back|medium|new|
|AI-2|**Medium**|The tool helper for simpler models works without memory|medium|new|
|DATA-1|**Medium**|Deleting a chat leaves its attachments and file copies on disk|medium|new|
|DATA-3|**Medium**|The setup program ships other people's work without their licence texts|medium|new|
|DATA-4|**Medium**|Removing Slate with all data leaves the cloud keys behind|medium|new|
|FEAT-2|**Medium**|A thread of a closed project continues inside another project|medium|new|
|PROM-2|**Medium**|The linked status documents contradict the released version|medium|new|
|SEC-5|**Medium**|Setup program is unsigned, and users are not told how to check it|medium|new|
|SEC-10|**Medium**|Setup starts downloaded programs without checking who made them|medium|new|
|SEC-11|**Medium**|The release job gives outside build tools too many rights|medium|new|
|SEC-17|**Medium**|A thread deleted during a reply comes back|medium|new|
|SEC-18|**Medium**|A saved cloud key goes to any new address|medium|new|
|SPEED-2|**Medium**|Sending a message freezes Slate when there are many threads|medium|new|



Audit of Slate 

16 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|SPEED-3|**Medium**|Big reviews and very long chats are drawn whole and freeze Slate|medium|new|
|SURV-6|**Medium**|After a crash there is no message and no report button|medium|new|
|UI-4|**Medium**|Voice mode hides approval requests, and Enter can approve one<br>unseen|medium|new|
|UI-5|**Medium**|Keyboard users must press Tab up to 27 times; F6 does nothing|medium|new|
|SURV-4|**Medium**|Threads exist in one place, without backup or export|large|new|
|CODE-36|**Medium**,<br>unconfirmed|Uninstalling while Slate runs can leave it half removed|small|new|
|AI-3|**Medium**,<br>unconfirmed|Ollama's own cloud models are shown as running on this machine|small|new|
|SEC-12|**Medium**,<br>unconfirmed|A planted file beside the setup could be loaded with it|small|new|
|SPEED-5|**Medium**,<br>unconfirmed|Opening Files may scan every file of a project, including node_modules|small|new|
|SEC-3|**Medium**,<br>unconfirmed|On Windows a curly quote can smuggle in a second command|medium|new|
|CODE-11|**Medium**,<br>unconfirmed|Hands-free voice can answer its own spoken replies|medium|new|
|PROM-1|**Medium**,<br>unconfirmed|README hides that computers without a usable graphics card are<br>refused|medium|new|
|CODE-106|**Medium**,<br>unconfirmed|Commands such as npm may be blocked on a standard Windows|medium|new|
|CODE-29|**Low**|Reverting a hunk can change the wrong copy of repeated code|small|new|
|CODE-30|**Low**|An answer that mentions the<br>`<think>`tag disappears into hidden<br>thinking|small|new|
|CODE-39|**Low**|One failed sentence ends the whole voice session|small|new|
|CODE-40|**Low**|No sound device: Slate shows speaking but stays silent|small|new|
|CODE-41|**Low**|Short noises count as speech and may be sent|small|new|
|CODE-42|**Low**|Microphone gain slider does nothing during a session|small|new|
|CODE-43|**Low**|A stuck audio device can hang the voice start forever|small|new|
|CODE-44|**Low**|An older setup file replaces a newer Slate without warning|small|new|
|CODE-45|**Low**|Every update puts the desktop shortcut back|small|new|
|CODE-54|**Low**|'Needs approval' stays forever on stopped actions|small|new|
|CODE-55|**Low**|'Review' does nothing for approvals in another thread|small|new|
|CODE-56|**Low**|Links written as references are not clickable|small|new|
|CODE-57|**Low**|The edit box ignores the chosen send key|small|new|
|CODE-58|**Low**|Rewind and Clear thread exist only as a setting|small|new|
|CODE-63|**Low**|A message waiting to be sent is lost when Slate closes|small|new|
|CODE-65|**Low**|Warnings from the core after the start never reach the user|small|new|
|CODE-66|**Low**|Keyboard shortcuts do not work with Russian or Greek layouts|small|new|
|CODE-67|**Low**|Failed key move can lose cloud keys from old versions|small|new|
|CODE-68|**Low**|Unused code and commands remain in the program|small|new|



Audit of Slate 

17 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|CODE-69|**Low**|One terminal test cannot pass on a Mac|small|new|
|CODE-79|**Low**|Some terminal programs leave the screen broken after resize or Restart|small|new|
|CODE-82|**Low**|PDF and media previews show a note meant for the developers|small|new|
|CODE-84|**Low**|The note on cut-off files gives impossible line counts|small|new|
|CODE-85|**Low**|A leftover terminal colour file is used by nothing|small|new|
|CODE-89|**Low**|Retrying a failed model download does nothing|small|new|
|CODE-90|**Low**|The tool steps field turns 50 into 150|small|new|
|CODE-91|**Low**|Imported router and tool models are labelled as chat models|small|new|
|CODE-92|**Low**|Cloud models appear as internal codes on three screens|small|new|
|CODE-95|**Low**|With reduced motion, the delete button looks finished too early|small|new|
|CODE-96|**Low**|Closing a menu loses the keyboard position in narrow windows|small|new|
|CODE-101|**Low**|Setup check and model import cannot succeed for other people|small|new|
|CODE-102|**Low**|A damaged checksum list lets model files through unchecked|small|new|
|CODE-104|**Low**|Signing certificate would be visible to every build step|small|new|
|AI-4|**Low**|A second badly written tool call ends the whole run|small|new|
|AI-5|**Low**|"Max tool steps" does not limit the number of tool calls|small|new|
|AI-6|**Low**|A silent cloud provider leaves the chat waiting forever|small|new|
|DATA-5|**Low**|The credit for the speech model is promised but shown nowhere|small|new|
|DATA-6|**Low**|Two project files say UNLICENSED while Slate is MIT|small|new|
|DATA-7|**Low**|A design page contains Lucide icons without their licence|small|new|
|DRILL-1|**Low**|Slate never checks whether Ollama is too old|small|new|
|DRILL-2|**Low**|An empty cloud account is reported as too many requests|small|new|
|FEAT-3|**Low**|A thread cannot be renamed|small|new|
|PROM-3|**Low**|Setup and shortcut pages show broken characters and an old version|small|new|
|PROM-7|**Low**|The first steps do not say which model to pull|small|new|
|PROM-8|**Low**|"Approve every change" is not true after choosing Session or Always|small|new|
|PROM-9|**Low**|The README explains a withdrawn voice engine twice|small|new|
|HAND-2|**Low**|People who find a security hole have no address to write to|small|new|
|PROM-10|**Low**|Sixteen commands are allowed for the window but were never built|small|new|
|PROM-11|**Low**|Four documented controls are missing or do nothing|small|new|
|SEC-7|**Low**|Git folders inside subfolders are not protected against writing|small|new|
|SEC-8|**Low**|On a shared Linux computer another user can plant a hook|small|new|
|SEC-21|**Low**|"Always" for a program stays valid after its file changes|small|new|
|SEC-22|**Low**|Some file types that run code can be opened like documents|small|new|
|SPEED-6|**Low**|The terminal becomes about ten times slower after 5,000 lines|small|new|
|SPEED-8|**Low**|Folders with more than 5,000 entries silently miss files|small|new|
|UI-7|**Low**|The thread filter shows threads that do not match|small|new|



Audit of Slate 

18 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|UI-8|**Low**|Ctrl+J opens the terminal but does not close it again|small|new|
|UI-9|**Low**|While dictating, almost nothing shows that the microphone is on|small|new|
|UI-10|**Low**|The voice mode button is almost invisible in the dark theme|small|new|
|UI-11|**Low**|README shows an empty, outdated screen and no hardware needs|small|new|
|UI-14|**Low**|Small grey text is too faint in nine of twelve themes|small|new|
|UI-15|**Low**|Closing the terminal by keyboard loses the place on the page|small|new|
|UI-16|**Low**|The same panel is called both "Review" and "Changes"|small|new|
|UI-17|**Low**|"Hunk reverted" covers the buttons of the Review panel|small|new|
|UI-22|**Low**|Error messages disappear after four seconds|small|new|
|UI-23|**Low**|The save bar covers the model field of a cloud provider|small|new|
|UI-24|**Low**|Line numbers and file names are drawn slightly off|small|new|
|UI-27|**Low**|Keyboard shortcuts are dead while a side panel covers the chat|small|new|
|UI-28|**Low**|Thumbs up and down look like feedback but do nothing|small|new|
|UI-29|**Low**|The same things have different names in README and app|small|new|
|UI-30|**Low**|Amber status text is too pale in light themes|small|new|
|UI-31|**Low**|Screen readers hear shortcut names without the keys|small|new|
|UI-32|**Low**|Settings offers "Mod+Enter", a key nobody has|small|new|
|UI-33|**Low**|File names in the tree are cut off at the bottom|small|new|
|UI-35|**Low**|The model download refuses a name without saying why|small|new|
|UI-36|**Low**|Settings search lists unrelated settings first|small|new|
|UI-37|**Low**|Settings explain themselves in programmer notes|small|new|
|UI-38|**Low**|Diffs are harder to read than they need to be|small|new|
|UI-39|**Low**|The shortcuts list cannot be scrolled with the keyboard|small|new|
|UI-40|**Low**|After each approval the keyboard loses its place|small|new|
|UI-41|**Low**|Small labels that puzzle or cover something|small|new|
|CODE-59|**Low**|Repeated edits can double a thread's size each time|medium|new|
|CODE-81|**Low**|The file tree hides failures and forgets which folders were open|medium|new|
|CODE-93|**Low**|The stand-in backend accepts what the real core refuses|medium|new|
|CODE-97|**Low**|Button hints in the image viewer appear behind the window|medium|new|
|SEC-9|**Low**|A faulty model server can fill the computer's memory|medium|new|
|SEC-19|**Low**|Nobody is warned when a used package gets a known hole|medium|new|
|SPEED-4|**Low**|Long code or tables make Slate stutter while the reply arrives|medium|new|
|SPEED-7|**Low**|Every start reads all saved conversations completely|medium|new|
|CODE-31|**Low**, unconfirmed|Some compatible providers may fail because of an empty error field|small|new|
|CODE-64|**Low**, unconfirmed|Closing can finish before the last conversation is written|small|new|
|CODE-103|**Low**, unconfirmed|A badly formatted installer still passes the Windows check|small|new|
|CODE-108|**Low**, unconfirmed|Letters with accents may arrive garbled from Windows commands|small|new|



Audit of Slate 

19 / 110 

|**ID**|**Severity**|**What is wrong**|**Effort**|**Status**|
|---|---|---|---|---|
|SEC-16|**Low**, unconfirmed|A middle click opens reply links past Slate's own check|small|new|
|SEC-13|**Low**, unconfirmed|A custom install folder may be open to other Windows users|medium|new|
|UI-18|**Low**, unconfirmed|Text cannot be enlarged beyond 16 pixels|medium|new|



### **Code** 

#### **CODE-1: Reopening a project folder can overwrite its last conversation** 

##### **Critical** · confirmed · effort small · new 

With Startup set to "New session", reopening a project folder shows an empty chat. The first message then replaces that project's previous conversation on disk, for good and without a warning. The reopened tab still points to the old conversation, whose messages were never loaded, so Slate saves only the new ones. 

- **Where:** `src/components/files/FilesPane.tsx:28` , `src/store/slices/chat.ts:132` , `src/bootstrap.ts:72` , `src-tauri/src/services/workspace.rs:282` 

- **Seen:** In a browser, with a saving stand-in following the Rust rule: folder reopened, 0 messages shown, "Good morning" sent, old title and messages gone. In a test: 40 saved messages became 2. 

- **Fix:** Load the old conversation before its tab appears, and never create an empty one under an existing number. 

1. In openFolder() in FilesPane.tsx, when the opened tab is new on screen, has an activeConversationId and its messages are not in memory, first await loadConversation() and hydrateConversation(), then call addTab(). 

2. If loading fails, call addTab() with activeConversationId null and show "Could not load that conversation". 

3. Do the same in repairFolder() before replaceTab(). 

4. In ensureConversation() in chat.ts, remove the branch `if (cur)` without details in memory, so that a new conversation is created instead. 

5. Do not make Rust refuse a save that shares no messages with the file: "Clear thread" saves an empty conversation on purpose and would stop working. 

Do this before CODE-18, which changes the same step of opening a folder. 

- **Proof that it worked:** A test with startup newSession, a saved 40-message conversation, folder reopened and one message sent: the old file still has its 40 messages. 

- **Second check:** Ran the project's own Rust storage code: the reopened folder kept its old conversation, 40 messages became 2, no backup. On the Files screen the same. With the corrected fix, the 40 stayed and 2 were added. 

#### **CODE-3: Reverting a file after one hunk wipes later work** 

##### **Critical** · confirmed · effort small · new 

A user who changes a file by hand after an agent edit, reverts one hunk and then presses Revert file loses that work for good. Reverting the hunk records the whole current file as the expected state, so the check for later changes passes. Revert file keeps no copy; Revert all has the same fault but first tries a checkpoint. 

- **Where:** `src-tauri/src/services/snapshots.rs:357` , `src-tauri/src/services/snapshots.rs:406` , `srctauri/src/services/snapshots.rs:414` 

- **Seen:** The revert logic was rebuilt outside the app. Without the hunk revert, the file revert is refused correctly. After one hunk revert it succeeded, and the hand-written line was gone from the file and every snapshot. 

- **Fix:** Keep noticing later changes after a hunk revert. 

1. In revert_hunk, compare the file with the recorded state before changing it. 

Audit of Slate 

20 / 110 

2. Update the recorded state only when they matched; otherwise keep the old one, so a whole-file revert is refused. 

3. Save a copy of the current file before every whole-file revert. 

4. Add a test for: edit, hand change, one hunk, whole file. 

- **Proof that it worked:** Let the agent change two places, add your own line between them, revert one hunk, then press Revert file. Slate refuses and your line is still there. 

- **Second check:** In a rebuilt copy of the logic, Revert file was refused before a hunk revert and erased the handwritten line after one. With the fix it was refused and the line stayed; normal reverts still worked. 

#### **CODE-2: Restoring a checkpoint can overwrite or delete an ignored .env file** 

##### **Critical** · confirmed · effort medium · new 

A user who adds a file such as .env to .gitignore after a checkpoint loses it. Restore puts the old contents back without a copy of the current ones, and Undo then deletes the file. The safety checkpoint skips ignored files, but the restore still changes them, although the dialog promises to leave them alone. 

- **Where:** `src-tauri/src/services/checkpoints.rs:124` , `src-tauri/src/services/checkpoints.rs:146` , `src/ components/history/HistoryPane.tsx:91` 

- **Seen:** The same Git commands were run with real Git on throw-away folders. The newer .env became the old one and was missing from the safety checkpoint. After Undo the file was gone, even when it had not changed. 

- **Fix:** Leave ignored files alone in every restore, by the ignore rules of now and those of the checkpoint being restored. 

1. In restore_checkpoint() (Undo uses it too), take the files that are only in the target checkpoint. Drop from the temporary target tree each one that exists on disk and is ignored now ( `git check-ignore --no-index -z -- stdin` ), so it is not overwritten. 

2. Take the files that are only in the safety checkpoint. Write the .gitignore files of the target into an empty temporary folder and run the same check with that folder as the work tree and the repository's own git folder. 

3. Drop the matches from a temporary copy of the safety tree, so they are not deleted. Undo needs this, because a restore also brings back the old .gitignore. 

4. Use these two trees for all three Git steps of the restore. Leave the saved checkpoints themselves unchanged. 

5. Add a test: checkpoint, ignore the file, change it, restore, undo. Run it with and without a Git repository in the folder. 

Do SEC-1 first and run the new Git commands through the same protected function, build() in git.rs. 

- **Proof that it worked:** Checkpoint a folder with .env, add .env to .gitignore, change .env, restore, then press Undo. The file keeps its newest contents after both steps. 

- **Second check:** Replayed with real Git 2.54: restore put the old .env back, the safety checkpoint lacked it, and Undo deleted it. The first fix still lost it at Undo. The corrected fix kept the newest .env through both steps. 

#### **CODE-9: One display error empties the whole window** 

**High** · confirmed · effort small · new 

If any part of the screen meets data it cannot draw, the complete window goes blank: no chat, no menus, no explanation, and unsent text is out of reach. React removes everything when no safety net (an error boundary) catches the error, and the project has none. 

**Where:** `src/App.tsx:97` , `src/main.tsx:38` 

- **Seen:** One damaged message was put into the open conversation in the browser: the window went from the full screen to 0 characters and 0 elements. A search of src/ finds no error boundary. 

- **Fix:** Add error boundaries, so that one broken part does not take the rest with it. 

Audit of Slate 

21 / 110 

1. Write one small ErrorBoundary component with a short text, "Try again" and "Copy details". 

2. First put one around each message in MessageList.tsx. When a message fails, show its text as plain text, so the reply stays readable. 

3. Put one around each of: left drawer, chat, right drawer, terminal. 

4. Put one around the whole app in App.tsx, with a "Reload" button that calls flushPersistence() first. This one alone is not enough: the same thread opens again and fails again. 

5. Add a test with a reply of 5,000 '>' signs. 

SEC-4 builds on this and stops the known harmful replies before they are drawn. 

- **Proof that it worked:** Put a message without blocks into the open conversation: only that message shows an error, menus and input still work. 

- **Second check:** A valid reply of 5,000 '>' signs emptied the window, and it was empty again after a restart, because the thread reopens. With error boundaries only that message was replaced, also after a restart. 

#### **CODE-13: Edits of several lines fail in files with Windows line endings** 

**High** · confirmed · effort small · new 

On Windows, the assistant cannot change two or more lines at once in many project files. Windows files often end lines with two invisible characters, while models write one. Slate compares the text exactly and refuses. The assistant then has to rewrite the whole file, which can change every line ending. 

- **Where:** `src-tauri/src/services/snapshots.rs:150` , `src-tauri/src/services/agent/tools/fs.rs:134` 

- **Seen:** The matching rule rebuilt in Python: one line in a Windows file is found, two lines give 0 matches, the same two lines in a Unix file are found. No code converts line endings. 

**Fix:** Match without regard to the kind of line ending and write back the kind the file already uses. 

1. In apply_edit(), if every line of the file ends in \r\n, turn lone \n in both the old and the new text into \r\n before searching. Do this always, not only when the text is not found: a one-line match with a longer replacement otherwise leaves mixed endings. 

2. If the file has mixed endings, search for the exact text first, and only when it is not found try once more with \r\n in both texts. 

3. Keep the rule that exactly one match is allowed. 

4. In write_file, when the file exists and uses \r\n throughout, convert the new content the same way. 

- **Proof that it worked:** A new Rust test edits two lines of a file with \r\n endings using text with \n. It succeeds and every line still ends in \r\n 

- **Second check:** Ran the real matching rule: a two-line edit in a Windows file was refused, and works with the fix. But replacing one line by two still left mixed line endings; the corrected fix avoids that. 

#### **CODE-14: The terminal goes silent after it is collapsed and opened again** 

**High** · confirmed · effort small · new 

Collapse the terminal and open it again: everything the shell prints from then on is thrown away, while typed keys still run. The user types blind. Hiding the panel runs the cleanup of the terminal view, which marks the running session as outdated, and opening it does not start or reconnect one. 

- **Where:** `src/components/terminal/TerminalView.tsx:164` , `src/components/terminal/TerminalView.tsx:91` , `src/components/layout/BottomTerminal.tsx:117` 

- **Seen:** Production build with a stand-in shell: "BEFORE" was shown; after collapse and expand, "WHILE CLOSED" and "AFTER" never appeared, and "ls" still reached the shell. With the fix below all three appeared. 

- **Fix:** Do not invalidate the session when the panel is only hidden. 

Audit of Slate 

22 / 110 

1. In the cleanup of the effect that creates the ResizeObserver, remove `gen.current++` . start() already raises it for a real restart. 

2. Add a test that hides and shows the view inside `<Activity>` . 

Do CODE-15 at the same time: Restart is greyed out because of it. 

- **Proof that it worked:** Open the terminal, run a command that prints every second, collapse it, expand it: the lines printed meanwhile and new ones are visible. 

- **Second check:** Built app with a real shell behind it: after collapsing and opening, neither the output printed meanwhile nor that of a new command appeared, though the shell ran. With the fix both appeared, and Restart still worked. 

#### **CODE-16: With the terminal open, typing jumps from the chat into the shell** 

**High** · confirmed · effort small · new 

After sending the first message, or opening a file, the cursor moves by itself into the terminal. What the user types next goes to the shell, and Enter runs it. The code focuses the terminal whenever the project tab record changes in any way, not only when the terminal opens or another tab is chosen. 

- **Where:** `src/components/layout/BottomTerminal.tsx:78` , `src/components/layout/BottomTerminal.tsx:82` **Seen:** Production build: typed a message, pressed Enter, went on typing "and rm it". Those nine characters arrived in the shell. Opening README.md in the file tree also moved the focus. With the fix, neither happened. 

- **Fix:** Focus the terminal only when it opens or another project tab is chosen. 

1. In BottomTerminal, add `const activeId = active?.id;` . 

2. In the effect that calls `getControls(active.id)?.focus()` , use `activeId` instead of `active` , and make the dependency list `[open, activeId]` . 

3. Do not add a rule that skips the focus while the message box has it: opening the terminal from the message box would then no longer put the cursor in the terminal. 

- **Proof that it worked:** Open the terminal, click the message box, send a first message and go on typing: the text stays in the message box and nothing reaches the shell. 

- **Second check:** Built app, terminal open: after the first message of a session, "echo OOPS" typed next went to the real shell. After the second message it did not. With the dependency changed, both stayed in the message box. 

#### **CODE-4: The approval card does not show what an edit will change** 

**High** · confirmed · effort medium · new 

Whoever approves an edit sees only the file name, not the new text. A harmful or wrong change looks the same as a good one, and it is visible only after it is on disk. The README promises that you approve every change before it lands. 

- **Where:** `src/components/chat/ToolApprovalCard.tsx:66` , `src/components/chat/ToolCallBlock.tsx:20` , `README.md:9` 

- **Seen:** The card prints the target path and, for commands, the command line. The proposed text reaches the screen's memory (agentClient.ts:180), but no component displays it. 

- **Fix:** Show the proposed change on the card before the buttons. 

1. For edit_file, read old_string and new_string from argumentsJson and show them as removed and added lines. 

2. For write_file, show the new content. 

3. The card is not told whether the file already exists. Add a field for that to ApprovalRequired in srctauri/src/models.rs, fill it in handle_call() in run.rs, regenerate src/shared/bindings.ts, pass it on in 

Audit of Slate 

23 / 110 

agentClient.ts, and show "Replaces an existing file". 

4. Limit the height, let it scroll, also with the keyboard. Never cut text without saying so. 

5. In src/dev/mockBackend.ts, rename target and replacement to old_string and new_string, as the Rust core calls them. Otherwise the preview stays empty in the mock. 

- **Proof that it worked:** Ask for an edit. Before approving, the card shows the removed and added lines, and the file on disk is unchanged 

- **Second check:** Followed in the code: the card shows only the path for an edit. With the fix, the removed and added lines appeared on the card. The card cannot yet know whether a new file replaces an existing one. 

#### **CODE-18: Closing a project tab makes its restore points and undo list unreachable** 

##### **High** · confirmed · effort medium · new 

One click on the X, a middle click or Delete closes a project tab without asking. Opening the same folder again gives it a new internal number, and checkpoints and agent edits are stored under the old one. History and Review are then empty. An unsent message is lost too. 

- **Where:** `src/components/layout/ProjectTabs.tsx:27` , `src-tauri/src/services/workspace.rs:160` , `srctauri/src/services/checkpoints.rs:24` , `src/store/slices/workspace.ts:58` 

- **Seen:** In the app, Delete closed a tab with an unsent draft: no question, draft gone. In the Rust code, open_tab() makes a new random ID, and checkpoints and changes.json are looked up by tab ID only. 

- **Fix:** Tie restore points and the undo list to the folder instead of the tab. 

1. In persistence.rs, add an optional list of folder and tab ID to TabsFile, with an empty default for old files. Let save_tabs() carry it along, because it rewrites the whole file each time. 

2. In open_tab() in workspace.rs, when no open tab has the folder, reuse the ID from that list. Make a new ID only when there is none, and store it. 

3. For Locate folder, give the ID of the broken tab to the Rust side and keep it for the new path. Looking up the 

   - new path finds nothing, because the folder has moved. If the new folder already has an ID, keep that one. 

4. For folders without Git, Slate's own history is also named after the path (shadow_key in git.rs): move it to the new name in step 3. 

5. Ask before closing a tab that has a draft, a running agent or a running terminal command. 

Do CODE-1 first: once a folder gets its old tab ID back, its old conversation must be loaded before the tab appears. 

- **Proof that it worked:** Save a checkpoint, close the tab, open the same folder: History lists the checkpoint and Review lists the open edits. 

- **Second check:** Followed the Rust code: closing drops the tab, reopening always makes a new random ID, and both lists are read by that ID only. The records stay on disk, but no screen reaches them. The fix was read, not run. 

#### **CODE-17: The terminal may stay blank on Windows: it never answers the system** 

**High** · unconfirmed · effort small · new 

On Windows the terminal library normally asks the program for the cursor position before it shows anything, and waits for the answer. Slate reads that question and drops it; it has no way to answer. The shell could then stay blank on the main platform. Opening the terminal once on Windows 10 and 11 settles it. 

- **Where:** `src/components/terminal/VtScreen.ts:316` , `src-tauri/src/services/pty.rs:179` , `src-tauri/ Cargo.toml:34` 

- **Seen:** Followed the code: a request ESC[6n lands in `default: break` , and nothing writes a reply. That portablepty 0.9.0 makes Windows ask is known behaviour of that library, not checked here. pty.rs itself says "untested". 

Audit of Slate 

24 / 110 

**Fix:** Answer the standard questions a terminal gets. Do CODE-14 first, or a collapsed terminal cannot answer. 

1. In VtScreen, add `onReply: ((data: string) => void) | null = null` . 

2. In csi(), compare the raw parameters, so that private forms such as `ESC[>c` get no wrong answer: for final `n` , raw `6` replies ESC[row;colR (counted from 1) and raw `5` replies ESC[0n; for final `c` , raw empty or `0` replies ESC[?1;2c. 

3. In TerminalView's start(), set `screen.onReply = send` and add `send` to its dependency list. 

4. Add a test on Windows that opens a shell and waits for the prompt; src-tauri/tests/pty.rs runs on Unix only today. 

- **Proof that it worked:** A unit test feeds ESC[6n and expects ESC[1;1R. On Windows 10 and 11 the prompt appears within two seconds. 

- **Second check:** The library's source does switch on the Windows option that asks for the cursor position. A stand-in shell that waits for the answer stayed blank; with replies added, its prompt appeared. Windows itself was not available. 

#### **CODE-6: One image makes later messages in a project chat fail** 

**Medium** · confirmed · effort small · new 

With a text-only chat model and a separate vision model, the image question works. Every later text message in that project thread fails, because the old image is sent along to the text-only model, which is refused. Switching to a cloud model fails too. 

- **Where:** `src/agent/agentClient.ts:79` , `src/chat/messages.ts:143` , `src-tauri/src/services/agent/ run.rs:214` , `src-tauri/src/services/request_builder.rs:490` , `src-tauri/src/services/provider.rs:133` 

- **Seen:** Sent an image, then 'Now rename the variable'. The second request went to slate-chat with the image in its history. In Rust, any image for a model without vision returns an error; only the newest message decides the model. 

- **Fix:** Leave images out of older messages when the chosen model cannot read them. 

1. In wire_message() in request_builder.rs, for messages before the last user message, replace the images with the text '[image omitted]' when the model has no vision. 

2. Do the same in chat_messages() in provider.rs. 

3. Keep the error only for images in the newest message. 

- **Proof that it worked:** Rust test: history with an image plus a new text message builds a valid request for a model without vision, and for a cloud model. 

- **Second check:** Ran the real Rust core with a stand-in Ollama: after one image, both later text messages failed with "slate-chat cannot read images". A cloud request failed too. With the fix all were accepted, and vision models still got the image. 

#### **CODE-7: One refused setting silently stops all settings from being saved** 

**Medium** · confirmed · effort small · new 

If someone uses a remote Ollama address and turns "Allow remote" off, the screen shows it off, but nothing is saved. Every later change is lost too, including turning automatic shell approval off, so the agent keeps running commands unasked. Slate sends all settings together, Rust refuses them all, and the error is only logged. 

- **Where:** `src/bootstrap.ts:22` , `src/store/slices/settings.ts:43` , `src/components/settings/ SettingsView.tsx:149` , `src-tauri/src/commands/workspace.rs:58` , `src-tauri/src/commands/agent.rs:57` 

- **Seen:** With a stand-in applying the Rust rule, remote and shell approval were turned off. Screen: both off, light theme. Saved: both still on, dark theme. Messages shown: 0. The agent reads the saved copy. 

- **Fix:** Show a refused save, and do not send a combination that Rust refuses. 

Audit of Slate 

25 / 110 

1. In toggleRemote(), when remote is turned off while the address is remote, also set the address and its input field back to http://localhost:11434, and tell the user. 

2. In bootstrap.ts, let persistSettings pass the error on instead of catching it. 

3. In the settings slice, when Rust refuses the values (PermissionDenied or Config), load the saved settings with get_settings and show the reason in a message that stays. 

4. When writing itself failed (Io), keep the new values on the screen, say that they are not saved, and try again. Do not put the old values back. 

5. Do the same in flushSettings(). 

Do SURV-1 first and use its banner. 

- **Proof that it worked:** Set a remote address, turn remote off, turn automatic shell approval off, restart: both are off. A test with a refusing backend shows a message and the old value. 

- **Second check:** The real Rust code refused the settings: screen showed remote and shell approval off, saved copy had both on. Only the address field shows a warning. With the fix, a message appeared and shell approval was saved as off. 

#### **CODE-8: A briefly locked file at startup can erase open projects and drafts** 

**Medium** · confirmed · effort small · new 

If another program, such as a virus scanner, blocks the tabs or drafts file while Slate starts, the user loses the list of open projects and unsent text. Slate loads empty defaults after one failed read, and the next automatic save overwrites the good file. No backup is made. 

- **Where:** `src-tauri/src/services/persistence.rs:401` , `src-tauri/src/services/persistence.rs:131` , `src/ bootstrap.ts:140` 

- **Seen:** In a rebuild with a temporarily unreadable file, three saved tabs were replaced by one 'New project' tab at the first save, with no other copy. Writes are retried for exactly such locks, but reads are not. 

- **Fix:** Never save over a file that could not be read. 

1. In read_versioned(), repeat a blocked read with the same short waits that write_atomic_with() uses. 

2. If it still fails, remember that this file was not read. Before the first save to it, copy the existing file to 

   - `<file>.unread-<time>` and tell the user where it is. If the copy fails, refuse the save and show that. 

3. Do not simply allow saving again once the file is readable: the empty list in memory would then still overwrite it. 

4. Add tests for a short block, a long block and a missing file. 

Do SURV-1 first. A save refused here is shown in its banner, without repeating it by itself. 

- **Proof that it worked:** Make tabs.json unreadable, start Slate, make it readable again, wait for an autosave and restart. All projects and drafts are back. 

- **Second check:** In the real Rust code, on a Mac with an unreadable file, 3 projects and 1 draft became one empty project after the next save. With repeated reads a 200 ms block was harmless; a longer one left a copy. 

#### **CODE-15: Terminal always says "not started"; Clear and Restart never work** 

##### **Medium** · confirmed · effort small · new 

In the shipped build the terminal bar never changes: "not started" while a shell runs, and Clear and Restart stay grey. After "exit" or a failed start, no button brings the shell back and no error bar appears. The React compiler caches the status, because the hook reads it outside what the compiler can see changing. 

- **Where:** `src/components/terminal/sessions.ts:29` , `src/components/layout/BottomTerminal.tsx:84` 

- **Seen:** Production build with a stand-in shell: running and after exit code 0, both times "not started", Clear and Restart disabled. After the change below: "running", then "exited (0)", both buttons enabled. 

Audit of Slate 

26 / 110 

**Fix:** Let the hook return what it subscribes to. 

1. In useTerminalStatus(), use `useSyncExternalStore(subscribe, () => getStatus(tabId))` for the status and a second one with getControls(tabId) for the controls, and return those. 

2. In BottomTerminal, take `controls` from the hook and delete the line `const controls = getControls(...)` . 

- **Proof that it worked:** In a production build, open a terminal: the bar says "running" and Restart is enabled. Type exit: it says "exited (0)" and Restart opens a new shell. 

- **Second check:** Built app with a real shell: "not started" and grey buttons while running and after "exit 3". With the fix: "running", then "exited (3)"; Restart opened a new shell. The 23 layout tests passed. 

#### **CODE-22: The agent edits without a restore point when the checkpoint fails** 

##### **Medium** · confirmed · effort small · new 

Users are told Slate saves a checkpoint before each agent run that edits files, but this can silently not happen. When it fails, for example because Git is missing, only the log records it and the agent goes on. Shell commands, which can also change files, never trigger one. 

- **Where:** `src-tauri/src/services/agent/run.rs:117` , `src/components/history/HistoryPane.tsx:124` 

- **Seen:** Read in the code: the function returns at once for every category except Edit, marks the checkpoint as taken before trying, and turns an error into a log warning. No event reaches the screen. 

- **Fix:** Make the promise true or tell the user. 

1. Take the checkpoint before the first tool that can change files, including shell commands. 

2. When it fails, show the reason and ask whether to continue without a restore point. 

3. Try again before the next edit instead of only once. 

- **Proof that it worked:** Start Slate without Git and let the agent edit a file. A clear warning appears before the first edit. With Git, a shell command creates a checkpoint first. 

#### **CODE-23: Checkpoints silently leave out large files and nested projects** 

**Medium** · confirmed · effort small · new 

A user may believe everything is saved when it is not. Files over 50 MB and folders with their own Git history are left out, so a restore reports success while they keep their newer contents or stay deleted. Only the log mentions large files; nested projects are not mentioned at all. 

**Where:** `src-tauri/src/services/checkpoints.rs:232` , `src-tauri/src/services/checkpoints.rs:236` 

- **Seen:** With real Git and a lowered size limit, a changed large file kept its new contents after a successful restore, and a deleted one stayed deleted. A nested project's file also stayed changed; its contents were never in the checkpoint. 

- **Fix:** Say what a checkpoint does not contain. 

1. Collect the skipped large files and nested Git folders while saving. 

2. Store the list with the checkpoint. 

3. Show it after saving and in the restore dialog. 

- **Proof that it worked:** Save a checkpoint in a folder with a 60 MB file and a nested Git project. The list and the restore dialog name both as not included. 

Audit of Slate 

27 / 110 

#### **CODE-25: A damaged undo list is erased by the next agent edit** 

**Medium** · confirmed · effort small · new 

If the file listing the agent's changes cannot be read once, the next edit replaces it with a list holding only that edit. All earlier changes of the tab can then no longer be reverted in Slate, and nobody is told. The code treats an unreadable list as an empty one. 

**Where:** `src-tauri/src/services/snapshots.rs:224` , `src-tauri/src/services/snapshots.rs:98` 

- **Seen:** Line 224 uses an empty list whenever loading fails and saves it straight afterwards. Settings files are moved aside in this situation; this file is not. The older snapshots stay on disk without anything pointing to them. 

- **Fix:** Do not continue with an empty list after a failed read. 

1. Load the list before writing the user's file and stop the edit if reading fails for a passing reason. 

2. If the contents are damaged, move the file aside and show a notice. 

3. Add a test with a damaged list. 

- **Proof that it worked:** Damage the list by hand and let the agent edit a file. The damaged file is still there under another name and a notice is shown. 

#### **CODE-27: A reverted hunk still looks active** 

**Medium** · confirmed · effort small · new 

After reverting one hunk, the user still sees it with its Revert button, and pressing it again gives a conflict message. The program knows which hunks were reverted but does not send this to the screen, so the number of changed lines is wrong too. 

- **Where:** `src-tauri/src/services/snapshots.rs:286` , `src/components/changes/DiffView.tsx:77` 

- **Seen:** list_changes returns the original record, which has no field for reverted hunks. DiffView draws a Revert hunk button for every hunk in it. 

- **Fix:** Tell the screen which hunks are already reverted. 

1. Add the list of reverted hunks to the change record. 

2. Show those hunks as reverted, without a button. 

3. Leave them out of the line counts. 

**Proof that it worked:** Revert one of two hunks. It is marked as reverted, its button is gone and the count drops. 

#### **CODE-32: Dictation hears nothing when push-to-talk is switched on** 

**Medium** · confirmed · effort small · new 

People who switched on push-to-talk click the composer microphone, see it active, speak, and get no text or 

explanation. Slate mutes every new session in push-to-talk mode, but the talk button exists only in the voice window, which dictation keeps closed. 

- **Where:** `src/voice/voiceRuntime.ts:240` , `src/voice/voiceRuntime.ts:330` , `src/components/chat/ PromptCapsule.tsx:240` 

- **Seen:** In the running app with push-to-talk on, clicking the microphone sent voice_start and then voice_set_mode muted; the button showed "Stop dictation", pressed, and no talk button was visible. 

- **Fix:** Ignore the push-to-talk setting for dictation, because the click itself starts and stops it. 

1. In startVoiceSession, set pushToTalk to false when dictating is true. 

2. In the subscription that mutes when push-to-talk is switched on, skip sessions that are dictating. 

3. When a dictation is turned into the full voice window, apply the push-to-talk mute then. 

Audit of Slate 

28 / 110 

**Proof that it worked:** Add a test: pushToTalk true, toggleDictation, expect no voice_set_mode muted call and muted false in the voice store. 

#### **CODE-35: Pressing Cancel during an update removes your existing Slate** 

**Medium** · confirmed · effort small · new 

Someone updating Slate who presses Cancel while files are copied ends up without Slate: program, shortcuts and Windows entry are gone, and no message explains it. Cancel runs a full uninstall afterwards, without checking whether Slate was already there. Chats and settings stay. 

**Where:** `installer/src/ui.rs:645` , `installer/src/ui.rs:755` , `installer/src/install.rs:155` 

- **Seen:** After a successful install with cancel set, the code always calls uninstall and ignores its result. The outcome contains was_existing, but it is not looked at. Followed in code; not run on Windows. 

- **Fix:** Never uninstall a Slate that was there before. 

1. In spawn_install, when cancel is set and outcome.was_existing is true, report the update as finished instead of running uninstall. 

2. Better: check cancel inside install before the first file is replaced, and disable the Cancel button from then on. 

3. For a new install, start the app only after the last cancel check, and show a message if the rollback fails. 

- **Proof that it worked:** On Windows with an older Slate installed, start the update and press Cancel while files are copied. Slate must still start and be listed in Apps. 

#### **CODE-37: Choosing an existing folder installs Slate straight into it** 

**Medium** · confirmed · effort small · new 

Someone who browses to a folder such as D:\Programs or another program's folder gets Slate's files loose inside it. An existing uninstall.exe or DirectML.dll there is overwritten, and removing Slate later deletes it. The function that would add a "Slate" subfolder exists but is never used. 

- **Where:** `installer/src/ui.rs:442` , `installer/src/paths.rs:163` , `installer/src/install.rs:178` , `installer/src/install.rs:491` 

- **Seen:** browse_folder puts the picked folder in the box unchanged. resolve_destination has no caller outside its tests. install writes uninstall.exe and DirectML.dll without checking who owns them. 

- **Fix:** Add a "Slate" subfolder to the folder that was picked. 

1. In browse_folder, call resolve_destination(&folder) before set_path. 

2. In install, refuse a folder that has uninstall.exe or DirectML.dll but no slate.exe, with a clear message. 

3. Keep a typed path or an existing Slate folder as it is. 

- **Proof that it worked:** Pick a folder holding another program's uninstall.exe: the box must show the Slate subfolder, and that file must be unchanged after install and uninstall. 

#### **CODE-38: Dictation refuses to start without the speaking voice model** 

**Medium** · confirmed · effort small · new 

Someone who only wants to dictate and has only the speech recognition model gets an error and cannot use the microphone. Every session demands the model for spoken replies too, although dictation never speaks. 

- **Where:** `src-tauri/src/services/voice/mod.rs:496` , `src/voice/voiceRuntime.ts:216` , `docs/SETUP.md:59` 

- **Seen:** start() resolves provider.tts(&config)? before opening the microphone. The start request carries no sign that this is dictation, and the setup guide does not say dictation needs both models. 

- **Fix:** Ask for the speaking model only when replies will be spoken. 

Audit of Slate 

29 / 110 

1. Send autoSpeak false when dictating is true in startVoiceSession. 

2. In start(), check the text-to-speech model only when auto_speak is true. 

3. When speaking is asked for later and the model is missing, show that error without ending the session. 

**Proof that it worked:** With only the stt folder filled, dictation must start and give text; opening the voice window must name the missing model. 

#### **CODE-46: Agent failures only say 'Something went wrong'** 

##### **Medium** · confirmed · effort small · new 

In a project chat, a stopped Ollama, too little GPU memory or a missing model all show 'Something went wrong' with a Retry button. The real cause arrives from the core and is thrown away, so users cannot tell what to repair. 

- **Where:** `src/agent/agentClient.ts:145` , `src/agent/agentClient.ts:188` , `src-tauri/src/services/agent/ run.rs:459` 

- **Seen:** Sent the same 'Ollama is not reachable' error both ways. Plain chat: cause, address and 'ollama serve'. Agent run: 'Something went wrong', stored error empty. 

- **Fix:** Keep the error that arrives in the stream and use it when the run finishes. 

1. In startAgentRun(), when ev.type is 'stream' and ev.data.type is 'error', store ev.data.data in a variable. 

2. In the 'finished' case, pass that variable to finish() instead of null when the status is 'error'. 

3. Add the case to agent.test.tsx. 

**Proof that it worked:** Test: stream error OllamaUnavailable followed by finished/error gives a message error with kind OllamaUnavailable. 

#### **CODE-48: The skills menu has no feature behind it** 

**Medium** · confirmed · effort small · new 

The message box says '/ for skills' and has a 'skill' button. The command that lists skills does not exist in the core, so real users always get 'Skills unavailable'. The practice backend returns invented skills, which hides this from tests and screenshots. 

- **Where:** `src/chat/sources.ts:11` , `src/components/chat/PromptCapsule.tsx:213` , `src/components/chat/ PromptCapsule.tsx:231` , `src-tauri/src/allowlist.rs:71` , `src/dev/mockBackend.ts:226` 

- **Seen:** Searched the whole Rust core for list_skills: one hit, a name in a list. No command with that name is registered. The screen code turns the refusal into 'Skills unavailable'. 

- **Fix:** Hide skills until they exist. 

1. Remove the 'skill' button and '/ for skills' from the message box in PromptCapsule.tsx, and do not open the '/' menu. 

2. Remove list_skills from mockBackend.ts so practice mode behaves like the real app. 

3. Put them back together with a real list_skills command and code that uses the chosen skill. 

- **Proof that it worked:** The installed app shows no skills button; typing '/' opens no menu. 

#### **CODE-49: 'Session' approval for project commands has no effect** 

##### **Medium** · confirmed · effort small · new 

When the agent wants to run a project command, the card offers 'Session: allow this tool for the rest of this session' and then shows 'Allowed for session'. The next command asks again, every time, because the rule for commands ignores that choice. 

Audit of Slate 

30 / 110 

- **Where:** `src/components/chat/ToolApprovalCard.tsx:76` , `src-tauri/src/services/agent/run.rs:655` , `srctauri/src/services/shell_policy.rs:361` 

- **Seen:** Followed the choice in the code: it is stored for run_terminal_command, but the check for commands sets 'session_allowed: false' as a fixed value and is not given the stored one. 

- **Fix:** Do not offer a choice that is not honoured. 

1. In ToolApprovalCard, hide 'Session' and ignore the A key when category is 'shell'. 

2. In run.rs, treat allowSession for shell as allowOnce so nothing unused is stored. 

3. If you do want it, allow only the exact same command, as already done for run_shell. 

**Proof that it worked:** The card for run_terminal_command shows only Deny and Approve, and A does nothing. 

#### **CODE-51: Types and tags in angle brackets vanish from answers** 

**Medium** · confirmed · effort small · new 

When a model writes `Vec<String>` or `<div>` in an ordinary sentence, the part in brackets is removed from the screen without a trace. Developers read a wrong type or an incomplete instruction. Copying the reply does contain it. 

- **Where:** `src/components/chat/markdown/Markdown.tsx:43` 

- **Seen:** 'Change the type to `Vec<String>` or `Map<K, V>` , then wrap it in a `<div>` element.' is shown as 'Change the type to Vec or `Map<K, V>` , then wrap it in a element.' 

- **Fix:** Show raw HTML as plain text instead of dropping it. 

1. Add a small remark plugin that turns every 'html' node into a 'text' node with the same value. 

2. Put it after remarkGfm in PLUGINS and remove skipHtml. 

3. Add a test with the sentence above and one with a script tag. 

- **Proof that it worked:** The test sentence is shown complete, and `'<script>'` appears as text without a script element in the page. 

#### **CODE-53: First-run help names a script the installed app lacks** 

**Medium** · confirmed · effort small · new 

Without models, Slate tells new users to run scripts/import-local-models.ps1. That file is only in the source code, not in the installed program, so the command fails. The other hint, 'ollama pull for a model', names no model. The same line appears under 'Model not loaded'. 

- **Where:** `src/components/chat/blocks/ErrorBlock.tsx:9` , `src/components/chat/SetupNotice.tsx:38` , `srctauri/tauri.conf.json:38` 

- **Seen:** The packaging settings list no extra files, and neither they nor the installer's code name the script. README step 3 for users says to pull a model in Models. 

- **Fix:** Send people to the Models screen. 

1. In SetupNotice and in ErrorBlock for ModelNotFound, replace the script line with a button 'Open Models'. 

2. Name one small recommended model with a copyable 'ollama pull' command. 

3. Keep the script in docs/LOCAL_MODELS.md for developers. 

- **Proof that it worked:** With no models installed, the notice offers a button that opens Models and mentions no script. 

Audit of Slate 

31 / 110 

#### **CODE-60: Closing a project tab deletes the unsent text and stops the agent** 

**Medium** · confirmed · effort small · new 

Ctrl+W, a middle click or the small x closes a project tab at once. A long unsent message in it is deleted, and a running agent is stopped. There is no question and no undo, although Slate asks before other destructive actions. 

- **Where:** `src/store/slices/workspace.ts:58` , `src/components/layout/ProjectTabs.tsx:27` , `src/lib/ commands.ts:43` , `src-tauri/src/commands/workspace.rs:88` 

- **Seen:** Closed a tab with a draft: no question, 0 messages, draft gone from memory; Rust's close_tab also removes it from disk and stops the run. 

- **Fix:** Ask only when something would be lost, and offer an undo otherwise. 

1. Make one function requestCloseTab() and use it for the shortcut, the x, the middle click and the right-click menu. 

2. If a run is active: ask "Stop the agent and close?". 

3. If there is a draft, attachment or waiting message: close, and show "Tab closed" with "Undo" that brings back tab and text. 

**Proof that it worked:** Type text, press Ctrl+W, choose Undo: tab and text are back. With a running agent a question appears. 

#### **CODE-61: Removing a cloud provider can leave its key behind unnoticed** 

##### **Medium** · confirmed · effort small · new 

When a user removes a provider, Slate also deletes its key from the system's key store. If that fails, for example because the store is locked, the provider disappears from the list and nobody is told. The key stays on the computer, and Slate no longer has a button to delete it. 

- **Where:** `src/store/slices/cloud.ts:166` 

- **Seen:** Removed a provider while the key store refused the deletion: the provider was gone from the list, 0 messages were shown. The error is caught and dropped. 

- **Fix:** Delete the key first, and remove the provider only when that worked. 

1. Make removeCloudProvider() wait for secretDelete(id). 

2. If it fails, keep the provider and show "The key could not be deleted" with the reason and "Try again". 

- **Proof that it worked:** A test with a refusing key store: the provider stays in the list and a message appears. 

#### **CODE-62: "New session" and "Open folder" are switched off in the menus** 

**Medium** · confirmed · effort small · new 

The File menu, the command palette and Ctrl+N offer "New session", "Open folder" and "Save checkpoint" as "Coming soon", although all three already work through buttons elsewhere. New users will think that basic things are missing. The entries were never connected. 

- **Where:** `src/lib/commands.ts:41` , `src/lib/commands.ts:46` , `src/lib/commands.ts:50` , `docs/ SHORTCUTS.md:66` 

- **Seen:** File menu in the browser: New session, Open folder and Export thread are greyed out. The same folder opened at once through the button in the Files pane. 

- **Fix:** Connect the entries to the functions that exist, and hide those without one. 

1. Move openFolder() from FilesPane.tsx and newSession() from ThreadsPane.tsx into shared functions, after CODE-1. 

2. Use them for session.new and folder.open, and createCheckpoint for checkpoint.save. 

Audit of Slate 

32 / 110 

3. Leave Export, Clear and Compact out of the menus until they work. 

4. Correct docs/SHORTCUTS.md. 

- **Proof that it worked:** Ctrl+N starts a new session, File > Open folder opens the folder dialog, no menu entry says "Coming soon". 

#### **CODE-71: One line of text can freeze the whole app through the terminal** 

**Medium** · confirmed · effort small · new 

If a file or program prints a certain short control code with a huge number, Slate stops responding for minutes or for good, and unsaved typing is at risk. The terminal repeats the scroll as often as the text asks, without a limit. Showing a prepared file is enough. 

- **Where:** `src/components/terminal/VtScreen.ts:290` , `src/components/terminal/VtScreen.ts:291` , `src/ components/terminal/VtScreen.ts:295` , `src/components/terminal/VtScreen.ts:296` 

- **Seen:** ESC[100000S took 1.4 seconds, ESC[1000000S 27 seconds, ESC[10000000S 265 seconds, on a busy Mac. The number may have over 200 digits. 

- **Fix:** Limit the number to the height of the screen. 

1. For the codes L and M use `Math.min(n(0, 1), this.bottom - b.y + 1)` . 

2. For S and T use `Math.min(n(0, 1), this.bottom - this.top + 1)` . 

**Proof that it worked:** A test that writes ESC[999999999S, T, L and M into VtScreen ends within 50 ms. 

#### **CODE-72: Clicking a thread while Settings or Models is open does nothing visible** 

##### **Medium** · confirmed · effort small · new 

The thread list stays on screen beside Settings and Models. A click on a thread opens it behind that screen, so the user sees no reaction and clicks again. "New session" and the plus button have the same gap. Only the small "Chat" button leads back. 

- **Where:** `src/components/threads/ThreadsPane.tsx:38` , `src/components/threads/ThreadsPane.tsx:79` , `src/ components/settings/viewStore.ts:20` 

- **Seen:** Production build: opened Settings, clicked the thread "hello there"; the main screen was still "Settings" 0.7 seconds later. 

- **Fix:** Return to the chat whenever a conversation is opened. 

1. In `open` and in `newSession` of ThreadsPane, call `useMainView.getState().closeView()` . 

2. Do the same in the commands session.new and folder.open and in the project tabs. 

- **Proof that it worked:** Open Settings, click a thread: the conversation is on screen. 

#### **CODE-73: The terminal uses only 60% of its width** 

##### **Medium** · confirmed · effort small · new 

Programs in the terminal wrap their lines far too early and leave the right side empty. Slate measures the width of a letter in the font of the interface, where W is wide, but draws the text in a narrower typewriter font. 

- **Where:** `src/components/terminal/terminal.module.css:8` , `src/components/terminal/ TerminalView.tsx:123` , `src/components/terminal/TerminalView.tsx:244` 

- **Seen:** At 1440 px: a letter was measured as 13.1 px and drawn as 7.8 px. The shell was told 104 columns where 175 fit. 

- **Fix:** Measure and draw with the same typewriter font. 

1. In terminal.module.css set `font-family: ui-monospace, "Cascadia Mono", Consolas, monospace` on .root. 

Audit of Slate 

33 / 110 

2. Set `font: inherit` on .rows, because the browser gives `<pre>` a font of its own. 

- **Proof that it worked:** In a 1396 px wide terminal the shell reports about 175 columns, and a line of that length ends at the right edge. 

#### **CODE-74: Japanese, Chinese and emoji cannot be typed into the terminal** 

**Medium** · confirmed · effort small · new 

Text that comes from an input method, the emoji panel or dictation disappears without a message. The terminal only sends key presses, and empties its hidden text field whenever such text arrives there. Commit messages and file names in those scripts cannot be typed, only pasted. 

**Where:** `src/components/terminal/TerminalView.tsx:241` , `src/components/terminal/keys.ts:23` 

- **Seen:** Simulated an input method that enters two Japanese characters: the field was emptied and nothing was sent to the shell. Pasting did send. 

- **Fix:** Send what arrives in the text field. 

1. In onChange, send the value to the shell and then empty the field, unless a composition is running. 

2. Add onCompositionEnd, which sends its text and empties the field. 

3. Leave onKeyDown early when `e.nativeEvent.isComposing` . 

- **Proof that it worked:** A test that ends a composition with ⽇本 finds exactly one write_terminal call with ⽇本 . 

#### **CODE-75: Pasting several lines into the terminal runs them all at once** 

**Medium** · confirmed · effort small · new 

Pasted text with line breaks goes to the shell unchanged, so every line runs immediately, also a hidden one copied from a web page. Modern shells ask the terminal to mark pasted text so that it waits for Enter; Slate ignores that request. 

- **Where:** `src/components/terminal/TerminalView.tsx:203` , `src/components/terminal/ TerminalView.tsx:190` , `src/components/terminal/VtScreen.ts:310` 

- **Seen:** Pasted two echo lines: the shell received "echo one", line break, "echo two", line break, with no marks around them. The request ?2004 is not handled anywhere. 

- **Fix:** Mark pasted text, and ask when the shell cannot. 

1. In VtScreen, remember mode 2004 on and off. 

2. On paste, turn line breaks into \r and remove ESC characters. If the mode is on, wrap the text in `ESC[200~` and `ESC[201~` . 

3. If it is off and there is a line break, show the text and ask first. 

- **Proof that it worked:** With mode 2004 on, pasting two lines sends one text that starts with `ESC[200~` . With it off, a question appears. 

#### **CODE-77: A suggestion button erases the message being typed** 

##### **Medium** · confirmed · effort small · new 

In an empty chat, a click on "Audit this repo" or its neighbours replaces whatever stands in the message box. A long question is gone without warning, and undo does not bring it back. 

**Where:** `src/components/layout/ChatStage.tsx:119` 

- **Seen:** Typed "My long carefully typed question", clicked the first suggestion: only the suggestion was left. Ctrl+Z and Cmd+Z changed nothing. 

- **Fix:** Never overwrite typed text. 

Audit of Slate 

34 / 110 

1. In onClick of the suggestions, read the present draft. If it is not empty, append the suggestion after a blank line. 

2. Or hide the suggestions as soon as something is typed. 

**Proof that it worked:** Type a sentence and click a suggestion: the sentence is still in the box. 

#### **CODE-80: The "current" mark in History points at the wrong checkpoint** 

**Medium** · confirmed · effort small · new 

After restoring an older checkpoint, "current" stands on the safety copy, the state just left. After any later edit it is wrong too, as the mark is simply put on the first row. That row can also be wrong: times are sorted as text, which fails when the clock changes. 

**Where:** `src/components/history/HistoryPane.tsx:138` , `src/components/history/historyApi.ts:17` 

- **Seen:** With a fresh safety copy on top, "current" stood on "pre-restore". In the night the clock goes back, 02:50+02:00 was placed above the later 02:10+01:00. 

- **Fix:** Show "latest" or compute the truth. 

1. Remove the sort in loadCheckpoints(): Rust already sends the newest first. 

2. Rename the mark to "latest" and never put it on a safety copy, or compare the present state of the folder with treeSha. 

**Proof that it worked:** Restore the oldest of three checkpoints: the safety copy is not marked "current". 

#### **CODE-83: Every thread from an earlier session is labelled "draft"** 

##### **Medium** · confirmed · effort small · new 

After a restart, finished conversations with many messages show "draft" in the thread list until they are opened. That looks like lost messages. The label counts only messages already loaded, and old threads are loaded on opening. 

- **Where:** `src/components/threads/threadStatus.ts:21` 

- **Seen:** Put a stored thread that was not loaded into the list: the card said "draft", three weeks old. 

- **Fix:** Tell "not loaded" from "empty". 

1. In threadStatusOf(), if `st.messages[c.id]` is undefined, return kind idle with an empty text or the preview. 

2. Better: store the number of messages in the summary and show it. 

- **Proof that it worked:** Restart the app: no thread with messages says "draft". 

#### **CODE-87: Switching profiles throws away your own look and default model** 

##### **Medium** · confirmed · effort small · new 

A profile is saved only when it is created. Someone who sets a theme and model in the built-in "Personal" profile, creates "Work" and goes back to "Personal" gets the factory look and no default model. Nothing warns them, and no button updates a profile. 

- **Where:** `src/lib/profiles.ts:21` , `src/lib/profiles.ts:70` , `src/lib/profiles.ts:78` , `src/components/ settings/SettingsView.tsx:720` 

- **Seen:** Set Sand, 16 px and slate-vision in Personal, created Work, clicked Switch on Personal: dark, 14 px, no default model. 

- **Fix:** Save the current look into the profile you are leaving. 

1. In applyProfile() and createProfile(), first copy theme, density, font size and default model from the live settings into the profile that is active now, then switch. 

2. Store followSystem in the profile as well, since switching now always turns it off. 

Audit of Slate 

35 / 110 

3. Do not copy when deleteProfile() removes the active profile. 

4. Change the hints, which say that a profile holds a fixed saved look. 

**Proof that it worked:** Set Sand and slate-vision in Personal, create Work, change to Nord, switch to Personal: Sand and slate-vision are back. Switch to Work: Nord. 

#### **CODE-94: Delete buttons ignore a normal click and never say why** 

**Medium** · confirmed · effort small · new 

Someone who clicks Delete, Revert, Forget or Remove sees nothing happen: the button must be held for 0.65 seconds, and no text says so. Screen readers and voice control, which send a plain click, cannot confirm at all. The button listens only to press-and-hold, not to click. 

**Where:** `src/primitives/HoldToConfirm.tsx:88` , `src/overlays/ConfirmDialog.tsx:25` 

- **Seen:** In the running app, a click event as a screen reader sends it and a quick mouse click both left the question open after more than a second. The dialog's whole text was title, body, Cancel, Delete. No description is attached to the button. 

**Fix:** Say that the button must be held, and offer a second way for a plain click. 

1. In ConfirmDialog.tsx, add a short line such as "Press and hold to confirm" with an id, and pass that id as describedBy to HoldToConfirm. 

2. In HoldToConfirm.tsx, add onClick. When event.detail is 0 and no hold just ran (a click from assistive technology), switch the button to a second state, "Click again to delete", and confirm on the next such click. 

3. After a short mouse click, make the hint line stand out. 

- **Proof that it worked:** Open a delete question: the hint is visible and is the button's description. Two element.click() calls confirm; one short mouse click does not. 

#### **CODE-98: Tests for approvals, files, history and settings never run automatically** 

**Medium** · confirmed · effort small · new 

A change can break the agent's approval card, history, file view or settings, and GitHub still shows green. Only 9 of 23 browser test files run there, while CONTRIBUTING.md promises the same set as on a developer's computer. The rest depends on someone remembering it. 

**Where:** `.github/workflows/ci.yml:95` , `.github/workflows/ci.yml:112` , `CONTRIBUTING.md:33` 

- **Seen:** Compared both lists: 14 files with 39 of 75 written tests are in no job, among them agent, files, history, settings and models-settings. The spacing check that nobody runs automatically, documented as 62 of 62, now gives 61 of 62. 

- **Fix:** Run the whole Chromium suite on every pull request. 

1. In ci.yml, add a job that installs Chromium and runs: npx playwright test --project=chromium --no-deps 

2. Keep the two speed tests out of it, because they need a quiet machine; --no-deps does that. 

3. Correct the expected title-bar padding in scripts/measure-spacing.mjs from space(3) to 0, if the new look is intended. 

4. Make the job required before merging. 

- **Proof that it worked:** The job's log lists agent.spec.ts, files.spec.ts, history.spec.ts and settings.spec.ts. Breaking the Approve button on a branch turns it red. 

Audit of Slate 

36 / 110 

#### **CODE-99: A release is published without running the app's own tests** 

**Medium** · confirmed · effort small · new 

Strangers can get an installer built from code whose tests fail. Pushing a version tag builds and publishes at once; the workflow runs only the installer's tests and never asks whether the normal checks passed for that commit. 

- **Where:** `.github/workflows/release.yml:50` , `.github/workflows/release.yml:52` , `.github/workflows/ release.yml:101` 

- **Seen:** Read every step from the tag to publishing: secret scan, version comparison, installer tests, build, publish. Neither npm test nor cargo test for src-tauri appears. For 0.5.0 the release notes show the checks were compared by hand. 

- **Fix:** Let the release depend on the same checks as every change. 

1. In ci.yml, add workflow_call under on:. 

2. In release.yml, add a job checks with uses: ./.github/workflows/ci.yml. 

3. Give windows-installer the line needs: checks. 

4. In ci.yml, add github.workflow to the concurrency group, so that a release does not cancel a normal run. 

- **Proof that it worked:** Push a test tag on a branch with one failing test: the windows-installer job is skipped and no release appears. 

#### **CODE-100: The guard against leaked keys skips key files** 

**Medium** · confirmed · effort small · new 

A contributor can commit a private key or certificate text file, and both GitHub and the release check say ok. The full scan opens only listed file endings: .pem, .key, .npmrc, .py and .env.production are not among them. In addition, the commit guard is not marked executable, so Git ignores it on Linux and macOS. 

- **Where:** `scripts/scan-secrets.mjs:16` , `scripts/scan-secrets.mjs:96` , `scripts/scan-secrets.mjs:56` , `.githooks/pre-commit:1` 

- **Seen:** Followed in the code, not tried with a planted secret. collectAll drops every file outside TEXT_EXT, though a rule for private key blocks exists. Git records the hook as mode 100644. If git diff fails, the commit scan treats it as no changes and reports ok. 

**Fix:** Scan every text file and make the guard fail loudly. 

1. In collectAll and collectStaged, drop the TEXT_EXT test; linesFromFile already skips binary files. 

2. Report any tracked .pem, .key, .pfx or .p12 file by name alone. 

3. In linesFromStagedDiff, exit with an error when git diff fails, and add --no-ext-diff --src-prefix=a/ --dstprefix=b/, because personal Git settings change those prefixes. 

4. Run: git update-index --chmod=+x .githooks/pre-commit 

5. In .gitattributes, add: `.githooks/*` text eol=lf 

**Proof that it worked:** New unit tests feed the scanner a list with a made-up .pem and .npmrc and expect two findings. git ls-files -s .githooks/pre-commit shows 100755. 

#### **CODE-105: After Stop, a finished edit stays hidden and steps look "Running"** 

**Medium** · confirmed · effort small · new 

Pressing Stop while a file is being written does not halt the write. The file changes, but the chat shows no change, and the step says "Running" or "Needs approval" for good. People may think nothing happened. The change can still be found and undone in the Changes panel after it reloads. 

- **Where:** `src/agent/agentClient.ts:206` , `src/chat/chatController.ts:114` , `src-tauri/src/services/ agent/run.rs:871` 

Audit of Slate 

37 / 110 

- **Seen:** The real chat code with a stand-in backend: Stop during write_file, then the message that the file changed. The reply was "stopped", the step still "running", the list of changes empty. 

**Fix:** Keep listening for results after Stop, and close every open step. 

1. In cancel(), stop taking text and approvals, but still handle fileChanged and toolResult until finished arrives. 

2. In settle(), give each step that is still running or waiting a final state such as "Stopped". 

3. After Stop, load the list of changes once more. 

4. In threadStatusOf(), return a neutral "stopped" with a grey icon when the last reply was stopped, not the green "done". 

- **Proof that it worked:** Repeat the test: after Stop, the late file change is in the list and no step has the state running or pendingApproval 

#### **CODE-5: 'Continue anyway' deletes the agent's work log and starts over** 

**Medium** · confirmed · effort medium · new 

After the step limit or a repeated call, the button says 'Continue anyway'. It instead throws away the reply, with every step and diff in it, and sends the original request again. The agent redoes the task on files it already changed. 

- **Where:** `src/chat/chatController.ts:60` , `src/chat/chatController.ts:340` , `src/chat/messages.ts:93` , `src/components/chat/MessageItem.tsx:127` 

- **Seen:** Stopped a run at the step limit after 3 edits. Reply before the click: 6 parts. After: 0 parts, 0 saved versions, and the new request had an empty history with only the original question. 

- **Fix:** Make the button continue from where the run stopped. 

1. Give ErrorBlock a separate onContinue for StepLimitExceeded and ToolLoopDetected. 

2. Start a new agent run whose history includes the stopped reply, built with toAgentHistory(). As user message send "Continue this task from where you stopped: " plus the original request, not only "Continue": the Rust router decides about tools from this text alone, and a separate tool model sees nothing else. 

3. Append the new blocks to the same reply. 

4. In beginReplyVariant(), keep a failed reply as a version when it contains tool calls or diffs. 

- **Proof that it worked:** Test: step limit after three tool results, click 'Continue anyway', and the three results are still shown and in the new request's history. 

- **Second check:** The button removed the whole reply without undo and sent the original task with empty history. Typing "continue" kept everything. Steps 2 and 3 of the fix worked, but the word "Continue" switched tools off for models without their own. 

#### **CODE-10: Letting go of the talk button throws away your words** 

**Medium** · confirmed · effort medium · new 

Anyone using push-to-talk loses what they said if they release the button when they finish speaking. The same happens to the last phrase when dictation is stopped or the microphone is muted. Slate only writes text after 0.6 seconds of silence, and releasing the button empties the recording first. 

- **Where:** `src-tauri/src/services/voice/mod.rs:731` , `src-tauri/src/services/voice/stt.rs:512` , `src/ voice/voiceRuntime.ts:368` , `src/voice/voiceActions.ts:39` 

- **Seen:** In a re-creation of the speech cutter, 4 seconds of speech followed by release gave no text and 4,160 ms discarded; holding 0.7 seconds longer gave the full phrase. In the app, release sends voice_set_mode muted at once. 

- **Fix:** When the talk button is released or dictation is stopped, turn the unfinished phrase into text first. 

1. In mod.rs, in the SetMode branch, do this only when the mode goes from PushToTalk to Muted. Muting in hands-free mode must keep discarding the phrase, or half a sentence is sent to the chat. 

Audit of Slate 

38 / 110 

2. There, before pipeline.reset(), first process the frames still waiting in frame_rx. Commands are handled before frames, so speech recorded during a slow recognition is still in that queue. 

3. Then take the current recording (with silence detection off: the `fixed` buffer), and send it through the same path as PipelineSignal::Final. 

4. Give voice_stop a "finish" option that does the same and waits for the text before ending the session. 

5. In toggleDictation, use that option and keep the session token valid until the last text has arrived. 

6. Keep Interrupt and a separate cancel as the ways to discard speech. 

**Proof that it worked:** Add a Rust test: feed 4 seconds of speech, then SetMode(Muted), and expect one TranscriptFinal. On Windows, hold, speak, release: the text appears. 

- **Second check:** Ran the real voice code with a stand-in recogniser: release after 4 seconds gave no text, waiting 0.7 seconds gave all. The first fix kept only 1.6 of 4 seconds when recognition was slow; the corrected one kept everything. 

#### **CODE-12: Cut-off cloud answers look complete** 

**Medium** · confirmed · effort medium · new 

Someone who gets half an answer from a cloud model takes it for the whole. Slate ignores the provider's reason for stopping, so an answer cut at the length limit, or by a connection that closes cleanly, looks finished. A connection that breaks in the middle usually does show an error. 

- **Where:** `src-tauri/src/services/provider.rs:21` , `src-tauri/src/services/provider.rs:263` , `src-tauri/ src/services/provider.rs:318` , `src-tauri/src/services/ollama_bridge.rs:504` 

- **Seen:** A rebuild of the stream reader was run against a stand-in provider. Answers ended by the token limit, by a filter or by an early close all finished as Done, without a warning. No Rust source mentions stop_reason or finish_reason. 

**Fix:** Tell the user why an answer ended and allow longer answers. 

1. In provider.rs, read stop_reason (Anthropic, in message_delta) and finish_reason (OpenAI, in choices), and pass the reason on with the Done message. 

2. Show 'The answer was cut off' with a Continue button when the reason is max_tokens or length, and say so when a filter stopped it. 

3. In run_cloud_turn, report an error when the stream ends with neither a reason nor a closing message. 

4. Add the model's max_output_tokens from the provider catalogue to CloudTarget, which does not carry it today, and use it instead of 4,096. Keep the limit of a quarter of the context window, and keep 4,096 when the catalogue does not know the model. 

- **Proof that it worked:** Send a stand-in answer ending with stop_reason max_tokens, and one that closes halfway. Both show a clear cut-off message; a normal answer does not. 

- **Second check:** Ran the real stream reader against a stand-in provider: answers stopped by the length limit ended as normal. A connection dropped mid-answer usually does show an error; only a clean close passes silently. The fix was not built. 

#### **CODE-19: Restoring in a subfolder also changes files outside it** 

**Medium** · confirmed · effort medium · new 

When the opened project is a subfolder of a larger Git project, restoring can roll back files elsewhere in that project, although the dialog speaks of files in this folder. The checkpoint contains the whole Git project's file list. A changed, staged file outside the folder can also block the restore completely. 

- **Where:** `src-tauri/src/services/checkpoints.rs:226` , `src-tauri/src/services/checkpoints.rs:146` , `srctauri/src/services/git.rs:491` 

Audit of Slate 

39 / 110 

- **Seen:** With real Git, a file outside the opened folder went back to its older committed version. In a second run, a staged and then changed outside file stopped the whole restore. Undo has the outside version. 

- **Fix:** Limit a restore to the opened folder. 

1. Find the folder's place inside the Git project. 

2. Build the target tree from the safety checkpoint and replace only that subfolder with the checkpoint's version. 

3. Add tests with a changed and a staged file outside the folder. 

- **Proof that it worked:** Open a subfolder, save a checkpoint, commit a change outside it, then restore. Only files inside the subfolder change. 

#### **CODE-20: Slate says nothing changed after a half-finished restore or revert** 

**Medium** · confirmed · effort medium · new 

A user is told nothing was restored or reverted while some files already were, and may keep working with a mix of old and new code. Restore can stop at a file it cannot replace, and Revert all stops at the first conflict. Both messages wrongly say nothing happened. 

- **Where:** `src/components/history/historyApi.ts:10` , `src/components/changes/changesApi.ts:29` , `srctauri/src/services/snapshots.rs:382` , `src-tauri/src/services/checkpoints.rs:150` 

- **Seen:** With real Git and one blocked folder, two of three files were restored before the command failed. In the rebuilt revert logic, one of two files was reverted before the conflict. Both cases lead to the 'nothing was' messages. 

- **Fix:** Report what was done, or undo it. 

1. Check all files for conflicts before Revert all writes the first one. 

2. When a restore fails, go back to the safety checkpoint automatically. 

3. If that fails too, list the changed files and name the safety checkpoint. 

4. Return counts from Rust and use them in the messages. 

- **Proof that it worked:** Let the agent change two files, edit the older one by hand and press Revert all. Either neither file changes, or the message names the reverted one. 

#### **CODE-21: Reverting a hunk of an older edit blocks Revert all** 

**Medium** · confirmed · effort medium · new 

After the user reverts one hunk of an older agent edit, Revert all and the newer edit's Revert file fail for that file, although only Slate touched it. The newer edit still expects the file as it was before the hunk revert. The user must then revert by hand. 

- **Where:** `src-tauri/src/services/snapshots.rs:357` , `src-tauri/src/services/snapshots.rs:406` 

- **Seen:** In the rebuilt logic, two edits to one file followed by a hunk revert in the first made both Revert all and the newer Revert file stop with 'changed since the edit'. Nothing else had changed. 

- **Fix:** Keep all edits of one file in step. 

1. After a hunk revert, find newer open edits of the same file whose recorded state matched the file before it. 

2. Decide whether they can be combined safely, or offer 'restore the file to before the session' with a safety copy. 3. Add a test with two edits and one hunk revert. 

- **Proof that it worked:** Let the agent edit one file twice, revert a hunk of the first edit, then press Revert all. The file returns to its state before the session. 

Audit of Slate 

40 / 110 

#### **CODE-24: Restore breaks images kept in Git LFS and changes line endings** 

**Medium** · confirmed · effort medium · new 

In projects using Git LFS, a restored image or other large file becomes a small text pointer, so it no longer opens. Text files can switch from Windows to Unix line endings. For safety Slate switches off Git's filters and personal settings, but these conversions are then missing. 

- **Where:** `src-tauri/src/services/git.rs:214` , `src-tauri/src/services/git.rs:392` , `src-tauri/src/ services/checkpoints.rs:146` 

- **Seen:** With real Git and a stand-in LFS filter, a changed image was replaced by its pointer text; the safety checkpoint still had the new image. A file with Windows line endings came back with Unix ones when the setting was only personal. 

- **Fix:** Handle conversions safely instead of dropping them. 

1. Skip LFS files in a restore, or fetch their real contents with a fixed, trusted git-lfs command. 

2. Read only the line-ending settings from the user's Git settings and pass them on. 

3. Warn before restoring when LFS files are affected. 

- **Proof that it worked:** In an LFS project, change an image and restore the older checkpoint. The image opens, or Slate says it was skipped. A Windows text file keeps its line endings. 

#### **CODE-26: Older messages are left out of long cloud chats without notice** 

##### **Medium** · confirmed · effort medium · new 

In a long cloud chat the model can forget the beginning, and the user is not told why. Slate drops the oldest turns to fit its context setting, 32,768 tokens by default, even when the cloud model can take far more. Nothing on screen says that messages were left out. 

- **Where:** `src-tauri/src/services/ollama_bridge.rs:453` , `src-tauri/src/services/request_builder.rs:404` 

- **Seen:** Read in the code: history_start removes whole old turns until the chat fits, and only the remaining part is sent. The interface only warns that the context is nearly full, not that messages are missing. 

- **Fix:** Show when messages are left out. 

1. Send the number of dropped turns with the start of the answer. 

2. Show a line in the chat where the model's memory begins. 

3. For cloud models, use the model's own limit unless the user set a lower one. 

- **Proof that it worked:** Hold a chat longer than the limit with a cloud model. A line shows which messages were not sent; raising the limit moves it. 

#### **CODE-28: Old checkpoints and snapshots are never deleted** 

**Medium** · confirmed · effort medium · new 

Slate slowly fills the disk and makes the project's .git folder grow. Only 50 checkpoints are shown, but each one points to the previous, so Git can never remove the older ones. Snapshots of edited files are also kept forever, including those of closed tabs. 

- **Where:** `src-tauri/src/services/checkpoints.rs:273` , `src-tauri/src/services/checkpoints.rs:314` , `srctauri/src/services/snapshots.rs:249` 

- **Seen:** After 60 checkpoints and a full Git clean-up, 50 were listed but the first one still existed, and all 11 MB remained. No code deletes stored snapshots. 

- **Fix:** Make old history removable. 

1. Save checkpoints without a link to the previous one. 

Audit of Slate 

41 / 110 

2. Delete snapshots that no open change uses, after a set age. 

3. Add a 'Delete old checkpoints' button that shows the space used. 

- **Proof that it worked:** Make 60 checkpoints with new contents and let Git clean up. The ten oldest are gone and the 50 newest can still be restored. 

#### **CODE-33: Interrupt and mute stop working while Slate is speaking** 

**Medium** · confirmed · effort medium · new 

If you talk while a reply is being read, the voice session freezes until the whole reply is generated: Interrupt, mute and new speech wait, and later microphone sound is dropped. The session waits for the speech engine inside the same loop that handles buttons, and one long reply holds that engine throughout. 

- **Where:** `src-tauri/src/services/voice/mod.rs:773` , `src-tauri/src/services/voice/mod.rs:806` , `srctauri/src/services/voice/mod.rs:905` 

- **Seen:** Partial and Final both await gate.acquire_owned() with only the stop signal as a way out. run_tts_job keeps the single permit for every sentence. The frame channel holds 256 frames, about 8 seconds. 

- **Fix:** Move transcription out of the loop that handles commands. 

1. Start each transcription as its own task and send its result back to the loop through a channel, keeping phrases in order. 

2. Skip a partial transcription when the engine is busy instead of waiting. 

3. Let the speech job release the permit between sentences. 

4. On Interrupt, cancel the speech job first and then clear the playback queue. 

- **Proof that it worked:** Add a test with a slow fake voice: speak, feed a phrase, send Cancel, and expect the "listening" state within 200 ms. 

#### **CODE-34: Long spoken sentences lose their beginning** 

**Medium** · confirmed · effort medium · new 

Someone listening to a reply can miss the start of a long sentence, or whole stretches of a long reply on a fast graphics card. The playback queue holds 10 seconds and silently deletes the oldest sound when more arrives, while a full sentence is delivered in one piece. 

**Where:** `src-tauri/src/services/voice/devices.rs:547` , `src-tauri/src/services/voice/tts.rs:39` 

- **Seen:** In a re-creation of the queue, one 14-second sentence lost its first 4 seconds. Six 8-second sentences generated at twice playing speed lost 18 of 48 seconds. Sentences may be 220 characters, roughly 14 seconds. 

- **Fix:** Make the voice wait for room in the queue instead of deleting sound. 

1. In push_pcm16, stop removing old samples; add samples only while there is room. 

2. Let the speech job wait in short steps until there is room, and check the cancel signal at every step. 

3. Release the engine permit while waiting, so speech recognition can run. 

- **Proof that it worked:** Add a test that pushes 14 seconds of samples with a slow reader and checks that the first sample is played first and none is missing. 

#### **CODE-47: 'Regenerate' on an old reply deletes all later turns unasked** 

**Medium** · confirmed · effort medium · new 

Regenerate is on every reply. Clicking it on an early one removes everything after it, without a question. An Undo message shows for 8 seconds; after that the turns are gone. Editing a prompt keeps the later turns as a version, regenerating does not. 

Audit of Slate 

42 / 110 

- **Where:** `src/chat/chatController.ts:340` , `src/chat/messages.ts:90` , `src/store/slices/toasts.ts:44` 

- **Seen:** Three questions and answers, then Regenerate on the first reply: 6 messages became 2, no dialog. 9.5 seconds later the Undo was gone and 2 messages were left. Same at 1440x900 and 1024x700. 

- **Fix:** Keep the later turns with the old version, as editing a prompt already does. 

1. Add the later turns ('tail') to the reply snapshot in beginReplyVariant(). 

2. In switchReplyVariant() and selectVariant(), give them back when that version is chosen. 

3. Until then, ask through confirmOrUndo() when there are later turns. 

**Proof that it worked:** Test: three turns, regenerate the first, switch back to version 1, and all six messages are there. 

#### **CODE-50: Continuing a stopped agent reply drops its tools and findings** 

**Medium** · confirmed · effort medium · new 

After Stop, 'Continue' on an agent's reply starts an ordinary chat. The model gets no tools and none of the files or command output it had collected, only its own sentences. It cannot finish the task and may claim that it did. 

- **Where:** `src/chat/chatController.ts:186` , `src/chat/chatController.ts:355` , `src/chat/messages.ts:133` 

- **Seen:** Stopped a run after it had read a file, then clicked Continue. No agent run started; one plain request went out with 'edit' and 'I will edit a.ts.', without the file content. 

- **Fix:** Continue an agent reply as an agent run. 

1. In startRun(), when the reply contains toolCall blocks, use startAgentRun() also for a continuation. 

2. Pass toAgentHistory() of the thread including the partial reply, with 'Continue' as the user message. 

3. Append the new blocks to the same reply. 

Shares its steps with CODE-5. 

**Proof that it worked:** Test: stop after a tool result, continue, and an agent request is made whose history contains that result. 

#### **CODE-52: The @ list silently misses files in larger projects** 

**Medium** · confirmed · effort medium · new 

The @ menu reads at most 120 folders and 2,000 files, then says 'No matching files' for everything else. It also keeps the first list until the tab changes, so a file the agent just created is missing. 

**Where:** `src/chat/sources.ts:31` , `src/components/chat/PromptCapsule.tsx:69` , `src/components/chat/ PromptCapsule.tsx:281` 

**Seen:** A project with 200 folders of one file each: 119 files listed after 120 separate requests, folder d150 absent. 

**Fix:** Let the core search for files instead of copying the tree. 

1. Add a Rust command that takes the typed text, walks the folder with the existing ignore rules and returns the best 8 paths. 

2. Call it from the @ menu with a short delay. 

3. Remove the cached list; as a first step, clear it whenever the menu closes. 

**Proof that it worked:** In a project with 200 folders, typing @ and the name of a file in the last folder lists it, also just after creation. 

Audit of Slate 

43 / 110 

#### **CODE-70: Review counts edits as files, and older edits cannot be reverted alone** 

**Medium** · confirmed · effort medium · new 

When the agent edits one file five times, Review shows five cards and "5 files". Reverting any but the newest fails with "File changed since the edit", though the user changed nothing. Each write is its own entry, and the oldest stands on top. 

- **Where:** `src/components/changes/SessionChanges.tsx:94` , `src/components/changes/ SessionChanges.tsx:54` , `src-tauri/src/services/snapshots.rs:392` 

- **Seen:** Followed the code: every write adds an entry with its own ID and the count is the number of entries. A whole-file revert needs the hash right after that edit, which the next edit has replaced. 

- **Fix:** Group the edits by file. 

1. In SessionChanges, group `list` by filePath, newest first, and count the groups. 

2. "Revert file" on a group reverts its edits newest first. 

3. For an older single edit, say "Newer edits to this file come first" instead of the conflict text. 

- **Proof that it worked:** Let the agent edit one file twice: Review says "1 file", and one press on Revert file brings back the original. 

#### **CODE-76: An open file preview keeps showing the old text after an edit** 

##### **Medium** · confirmed · effort medium · new 

When the agent, or another editor, changes a file that is open in the Files pane, the preview does not follow and says nothing. The user reviews text that is no longer in the file. It is read once when opened and never again while it stays visible. 

- **Where:** `src/components/preview/FilePreviewer.tsx:57` , `src/components/preview/FilePreviewer.tsx:66` **Seen:** Opened a file, then reported an agent edit to it: still one read, and the old text on screen. 

- **Fix:** Read the file again when it changes. 

1. In FilePreviewer, select the timestamp of the newest change of this path from the store and add it to the dependencies of the reading effect. 

2. For edits from outside, pass the batches of watch_workspace on to the preview; a second watcher for one tab replaces the first. 

**Proof that it worked:** Open src/a.ts in the preview and let the agent edit it: within a second the new line is visible. 

#### **CODE-78: The unit tests check different code than the one shipped** 

##### **Medium** · confirmed · effort medium · new 

The shipped app goes through the React compiler, which rewrites components; the tests skip that step. So the terminal tests are green while the terminal bar does not work in the real build. The terminal view, its screen model and its keys have no tests at all. 

- **Where:** `vitest.config.ts:5` , `vite.config.ts:9` , `src/components/layout/BottomTerminal.test.tsx:24` 

- **Seen:** vite.config.ts loads reactCompilerPreset, vitest.config.ts does not. The test "shows a failed PTY as an alert" passes, while the production build kept showing "not started". No test file exists in components/terminal. 

- **Fix:** Test what is shipped. 

1. Add the same babel plugin with reactCompilerPreset() to vitest.config.ts. 

2. Repair what then fails, starting with CODE-15. 

3. Add tests for VtScreen, keys and TerminalView: collapse and reopen, resize, exit, restart, paste. 

Audit of Slate 

44 / 110 

**Proof that it worked:** With the plugin added and sessions.ts unchanged, a test in which the status changes after the first drawing fails; after the repair it passes. 

#### **CODE-86: "Use default path" saves a folder that exists on nobody's computer** 

**Medium** · confirmed · effort medium · new 

The button stores the example text C:\Users\you\Documents\Slate-Models\models, with the literal user name "you". Voice then finds no models, even where the SLATE_MODEL_ROOT setting pointed to the right folder, because the saved path wins. Re-verify uses the same path and wrongly blames a full disk. 

- **Where:** `src/components/models/ModelsView.tsx:22` , `src/components/models/ModelsView.tsx:322` , `src/ components/settings/SettingsView.tsx:178` , `src/components/models/api.ts:40` , `src-tauri/src/services/ voice/mod.rs:188` 

- **Seen:** Clicked it: /Users/you/Documents/Slate-Models/models was saved (the Mac form). Re-verify with a "no such folder" answer showed "the disk is full or the models folder is not writable". 

- **Fix:** Let the Rust core name the real default folder, and use the example only as grey text. 

1. Add a command that returns Documents/Slate-Models/models for the current user, and whether it exists. 

2. Let "Use default path" save that answer, and hide the button when there is none. 

3. In ModelsView, pass modelRoot or null to ReverifyPanel, never the example. Let verify_model_manifest use resolve_model_root(), so SLATE_MODEL_ROOT counts there too. 

4. In friendlyError(), show the detail for Io when there is one. 

5. Change the tests that expect the example text to be saved. 

- **Proof that it worked:** Click "Use default path" as user anna: the saved path contains anna, not "you". Re-verify on a missing folder says that the folder was not found. 

#### **CODE-88: Local servers without a key cannot be used, though the guide promises it** 

**Medium** · confirmed · effort medium · new 

Someone who adds a local llama.cpp or vLLM server as a custom endpoint sees "Missing" key, cannot fetch models and never finds the model in any list. docs/PROVIDERS.md says that a key is optional there. Window and Rust core both insist on a stored key. 

- **Where:** `docs/PROVIDERS.md:69` , `src/chat/cloudTarget.ts:18` , `src/components/chat/ModelPicker.tsx:37` , `src/components/settings/SettingsView.tsx:106` , `src/components/settings/SettingsView.tsx:469` , `srctauri/src/services/ollama_bridge.rs:457` , `src-tauri/src/services/provider_catalog.rs:1050` 

- **Seen:** Added a custom endpoint at http://localhost:8000/v1 with my-model and no key: Fetch models stayed disabled and the default model list showed only slate-chat and slate-vision. 

- **Fix:** Treat a provider on this machine as ready without a key. 

1. Add one helper, providerReady(p) = p.hasKey or isLoopbackUrl(p.baseUrl), and use it in place of hasKey in cloudTargetFor, ModelPicker, SetupNotice, the default model list and the Fetch button. 

2. In Rust, when the address is loopback and no key is stored, leave out the authorization header instead of failing, for chat and for the model list. 

3. Show "Optional" instead of "Missing" for those cards. 

- **Proof that it worked:** With a small local server that has no key check: Fetch models lists its models, a message gets an answer, and the request carries no authorization header. 

Audit of Slate 

45 / 110 

#### **CODE-107: "Always" permissions cannot be seen or taken back** 

**Medium** · confirmed · effort medium · new 

Clicking "Always" for opening an app or folder is remembered for good, also after a restart. Nothing in Slate lists these permissions or removes them. Whoever clicked by mistake would have to find and delete a file by hand. 

- **Where:** `src-tauri/src/services/agent/approvals.rs:170` , `src/components/settings/ SettingsView.tsx:599` 

- **Seen:** approvals.rs can add and check, but has no remove. The Agent settings show five approval controls and none for this. A search of src/ found no other place. 

- **Fix:** Add a list of remembered permissions to Settings, Agent. 

1. Add list and remove functions to approvals.rs, each with a command. 

2. Show action, target and a Remove button per line, plus Remove all. 

- **Proof that it worked:** Click Always for an app, remove it in Settings, ask again: the approval card returns 

#### **CODE-36: Uninstalling while Slate runs can leave it half removed** 

##### **Medium** · unconfirmed · effort small · new 

If Slate is open, uninstalling can delete its shortcuts and Windows entry, then fail on the program itself, leaving no normal way to retry. The check for a running app probably misses the error Windows gives for files in use, and the entry is removed before the files. Settled by uninstalling on Windows with Slate open. 

- **Where:** `installer/src/detect.rs:250` , `installer/src/install.rs:460` , `installer/src/install.rs:512` 

- **Seen:** The check accepts only PermissionDenied; Windows normally reports a running program as sharing violation 32, another kind in Rust. Shortcuts and registry entries go first; a failed slate.exe delete then returns an error. 

**Fix:** Recognise files in use, and remove the Windows entry last. 

1. In is_file_in_use, also return true for raw_os_error 32 and 33. 

2. In uninstall, delete or rename slate.exe first and stop there if that fails, before touching shortcuts, registry or the uninstaller. 

3. Delete the shortcuts and registry entries only after the program files are gone. 

4. In install, do the same check before replacing the uninstaller. 

- **Proof that it worked:** On Windows, open Slate and run the uninstaller: it must say "Close Slate", with the shortcuts and Apps entry still present. 

#### **CODE-11: Hands-free voice can answer its own spoken replies** 

**Medium** · unconfirmed · effort medium · new 

With speakers instead of headphones, the microphone can hear Slate reading a reply, turn it into text and send it as your next message, again and again, also in agent mode. Listening continues during speech, nothing removes the echo, and both hands-free and spoken replies are on by default. Settled by one hands-free session on laptop speakers. 

- **Where:** `src-tauri/src/services/voice/mod.rs:756` , `src/voice/voiceRuntime.ts:157` , `src/store/ defaults.ts:48` , `docs/ROADMAP.md:801` 

- **Seen:** Frames go to speech recognition whatever the speaking state is; the final text goes straight to chat send. The roadmap asks for echo cancellation for this case, but capture has none. No headphone advice in the app or docs. 

- **Fix:** Do not listen for new messages while Slate is speaking, until echo cancellation exists. 

Audit of Slate 

46 / 110 

1. In the actor's Frame branch, drop recognition (keep the level meter) while a reply is playing and for about 300 ms after the playback queue is empty. 

2. Keep Interrupt as the way to cut in. 

3. Later, add echo cancellation and allow talking over a reply again. 

4. Until then, say in Voice settings that headphones are recommended. 

- **Proof that it worked:** On a laptop with speakers, ask for a long reply in hands-free mode; no new user message may appear without anyone speaking. 

- **Second check:** Ran the real voice code with a stand-in recogniser: sound arriving while a reply played became a finished text, which the app sends to chat. Whether laptop speakers are loud enough at the microphone needs a Windows test. 

#### **CODE-106: Commands such as npm may be blocked on a standard Windows** 

**Medium** · unconfirmed · effort medium · new 

On Windows, each command runs through PowerShell. There, npm usually means the script npm.ps1, and Windows' standard setting forbids scripts. "npm test" would then fail, though it works in a normal command window. Running "npm --version" through the assistant on a fresh Windows 11 settles it. 

- **Where:** `src-tauri/src/services/shell_policy.rs:37` , `src-tauri/src/services/shell_policy.rs:121` , `src-tauri/src/services/agent/prompt.rs:46` 

- **Seen:** Every command becomes powershell.exe -NoProfile -NonInteractive -Command "& 'npm' 'test'", without an execution policy. The tests of this tool run on Linux only (tests/shell_tool.rs:3). 

- **Fix:** Start programs directly on Windows, without PowerShell in between. 

1. For argv, look up the program in PATH with the endings .exe, .cmd and .bat, and start that file. 

2. Use Rust's own Command with separate arguments, which also quotes .cmd files safely. 

3. Keep PowerShell only for a command given as one text. 

4. Add a Windows test for npm --version and an argument with quotation marks. 

- **Proof that it worked:** On a fresh Windows 11 with Node, the assistant runs npm --version: exit code 0 and a version number 

#### **CODE-29: Reverting a hunk can change the wrong copy of repeated code** 

**Low** · confirmed · effort small · new 

In a file with repeated blocks, reverting a hunk can undo the text in another, identical block and still report success. Slate picks the match nearest to the old line number, but does not count lines added above it since the edit. 

- **Where:** `src-tauri/src/services/snapshots.rs:655` 

- **Seen:** In the rebuilt logic, eight lines were added above and a second block was given the same content. Reverting then changed line 12 instead of the agent's line 20, without a warning. 

- **Fix:** Do not guess between identical places. 

1. When several places match, compare the lines around them with the version saved after the edit. 

2. If more than one place still fits, refuse and offer to open the file. 

3. Add a test with repeated blocks. 

**Proof that it worked:** Repeat the test with identical blocks and lines added above. Slate reverts the right block or refuses, and never changes another one. 

Audit of Slate 

47 / 110 

#### **CODE-30: An answer that mentions the** `<think>` **tag disappears into hidden thinking** 

**Low** · confirmed · effort small · new 

When a local model's answer itself contains the text `<think>` , for example in an explanation of such models, everything after it is shown as thinking instead of as the answer. The program looks for this tag anywhere in the text, not only at the start. 

- **Where:** `src-tauri/src/services/ollama_bridge.rs:109` 

- **Seen:** Read in the code: push_content switches between answer and thinking at every `<think>` or `</think>` it finds, whatever came before, and also when the model already sends its thinking separately. 

- **Fix:** Recognise the tag only where a model really uses it. 

1. Accept `<think>` only before the first visible answer text. 

2. Ignore it when the model sends thinking in its own field. 

3. Add a test with the tag inside a code example. 

- **Proof that it worked:** Ask a local model to explain the `<think>` tag. The whole explanation appears in the answer. 

#### **CODE-39: One failed sentence ends the whole voice session** 

##### **Low** · confirmed · effort small · new 

A single failed transcription or spoken reply closes the running voice session, and the user has to start again. The core keeps going after such an error, but the screen treats every error as final and stops the session. 

- **Where:** `src/voice/voiceRuntime.ts:167` , `src-tauri/src/services/voice/mod.rs:820` 

- **Seen:** The error case calls voiceStop and sets status "error" for every error event. The core sends the same event for a lost microphone and for one failed phrase. 

- **Fix:** Tell passing errors apart from final ones. 

1. Add a "fatal" field to the voice error event: true for a lost microphone, false for one failed phrase or reply. 

2. In handleVoiceEvent, only show the message when fatal is false, and keep the session. 

- **Proof that it worked:** Send a non-fatal error in voiceRuntime.test.ts and expect status "live", the message set and no voice_stop call. 

#### **CODE-40: No sound device: Slate shows speaking but stays silent** 

##### **Low** · confirmed · effort small · new 

If the chosen speaker is missing or unplugged, replies are "spoken" without sound or warning. The core only writes a log line and expects the screen to play the sound, but the screen only draws the moving bars. The settings hint mentions this only in passing. 

- **Where:** `src-tauri/src/services/voice/mod.rs:503` , `src/voice/voiceRuntime.ts:131` , `src/components/ settings/registry.ts:206` 

- **Seen:** PcmPlayer::start failure becomes a log warning and None. handleSpeechChunk computes levels and a timer and plays nothing. 

- **Fix:** Tell the user when replies cannot be heard. 

1. Send a non-fatal notice event when PcmPlayer::start fails, and also when the output stream reports an error later. 

2. Show it in the voice window: "Replies cannot be played: speaker not found", with a link to the device setting. 

- **Proof that it worked:** On Windows, choose a USB speaker, unplug it and open voice mode: a message must appear before the first reply. 

Audit of Slate 

48 / 110 

#### **CODE-41: Short noises count as speech and may be sent** 

**Low** · confirmed · effort small · new 

In hands-free mode a click or cough can be treated as a phrase; if the recogniser finds a word in it, that becomes a chat message. The filter for sounds under 0.18 seconds never works, because it also counts the 0.6 seconds of silence that follow. 

- **Where:** `src-tauri/src/services/voice/stt.rs:589` , `src-tauri/src/services/voice/stt.rs:599` 

- **Seen:** In a re-creation of the speech cutter, a 90 ms sound came out as an 830 ms phrase. speech_ms grows on every frame, also silent ones, so it is always above min_speech_ms. 

- **Fix:** Count only voiced time for the minimum length. 

1. Add a voiced_ms counter in VadSegmenter that grows only when the frame is above the threshold. 

2. Compare voiced_ms with min_speech_ms; keep speech_ms for the 12-second limit. 

- **Proof that it worked:** Add a Rust test: 90 ms of tone and 1 second of silence gives Idle; 300 ms of tone gives SpeechEnded. 

#### **CODE-42: Microphone gain slider does nothing during a session** 

**Low** · confirmed · effort small · new 

Someone adjusting the gain in the open voice window sees no change in the level meter right below it, so it looks broken. The value is saved but only read when a session starts. 

**Where:** `src/components/voice/VoiceStage.tsx:326` , `src-tauri/src/services/voice/mod.rs:500` 

- **Seen:** The slider only calls update() on the settings. start_capture receives mic_gain once, and there is no command to change it later. 

- **Fix:** Apply the new gain to the running session. 

1. Keep the gain in a shared atomic value that the capture callback reads. 

2. Add a voice_set_gain command and call it from the slider. 

3. Or, as a stopgap, write "applies to the next session" under the slider. 

**Proof that it worked:** Move the slider to 0 in a running session: the input level must drop to zero. 

#### **CODE-43: A stuck audio device can hang the voice start forever** 

**Low** · confirmed · effort small · new 

If a sound driver hangs, voice mode keeps "starting" without end. There is a 5-second limit, but when it passes the code waits for the same stuck thread to finish. 

- **Where:** `src-tauri/src/services/voice/devices.rs:384` , `src-tauri/src/services/voice/devices.rs:522` 

- **Seen:** The timeout branch sets stop and then calls join.join(), which returns only when the thread that is still opening the device ends. 

- **Fix:** Do not wait for the stuck thread after a timeout. 

1. In both timeout branches, remove join.join() and let the thread go. 

2. Make sure the thread checks the stop flag after opening the device and closes it straight away. 

- **Proof that it worked:** Add a test with a fake opener that sleeps 30 seconds: start must return the timeout error within 6 seconds. 

Audit of Slate 

49 / 110 

#### **CODE-44: An older setup file replaces a newer Slate without warning** 

**Low** · confirmed · effort small · new 

Someone who opens an old downloaded setup file goes back to an older version without being asked, and that version may not understand newer settings or chats. The version comparison exists but is never used. 

- **Where:** `installer/src/install.rs:155` , `installer/src/ui.rs:645` 

- **Seen:** install reads previous_version only for the log and the result. compare_versions has no caller outside its tests. 

- **Fix:** Ask before installing an older version. 

1. When the window opens, compare the installed version with the setup version using compare_versions. 

2. If the setup is older, show both versions and ask to continue. 

3. In silent mode, stop with an error unless an --allow-downgrade option is given. 

- **Proof that it worked:** On Windows with 0.5.0 installed, start the 0.4.1 setup built with this change: it must ask first. 

#### **CODE-45: Every update puts the desktop shortcut back** 

**Low** · confirmed · effort small · new 

People who deleted the desktop shortcut get it again with each update unless they untick the box. The installer always starts with the box ticked and does not look at what is there now. 

- **Where:** `installer/src/cli.rs:38` , `installer/src/install.rs:231` 

- **Seen:** desktop_shortcut defaults to true for new installs and updates alike; the window takes the same default. 

- **Fix:** On an update, start from the shortcuts that exist now. 

1. When Slate is already installed, set desktop_shortcut to whether the desktop shortcut file exists. 

2. Keep true for a first install. 

**Proof that it worked:** Delete the desktop shortcut, run an update silently, and check that it does not come back. 

#### **CODE-54: 'Needs approval' stays forever on stopped actions** 

**Low** · confirmed · effort small · new 

After Stop, actions that were waiting or running keep the label 'Needs approval' or 'Running' in the thread, also after a restart, although nothing is waiting any more and no buttons are there. 

**Where:** `src/chat/chatController.ts:111` , `src/components/chat/ToolCallBlock.tsx:17` 

- **Seen:** Stopped a run with two open approvals in the running app: both cards disappeared, both lines still say 'Needs approval' under a reply marked 'Stopped'. 

- **Fix:** Close open actions when a run ends. 

1. In settle(), where open thinking blocks are closed, also change toolCall blocks with status pendingApproval or running to a new status 'stopped', or to 'denied'. 

2. Show it as 'Not run' for a waiting action and 'Stopped' for a running one. 

- **Proof that it worked:** Stop a run with an open approval: the line no longer says 'Needs approval', also after reopening the thread. 

Audit of Slate 

50 / 110 

#### **CODE-55: 'Review' does nothing for approvals in another thread** 

**Low** · confirmed · effort small · new 

If the user opens another thread while the agent waits, the bar still says '2 approvals, Review'. Clicking it, or its shortcut, does nothing, because the cards are in the other thread. The waiting actions are refused after 10 minutes. 

**Where:** `src/components/chat/ActivityTray.tsx:12` , `src/components/chat/ActivityTray.tsx:27` 

- **Seen:** Started an agent run in the running app, opened a new thread and clicked Review: 0 cards on screen before and after, focus stayed on the button. The threads list does say 'needs approval'. 

- **Fix:** Open the right thread first. 

1. In focusOldest(), compare the approval's conversationId with the active one. 

2. If it differs, call openConversation(tabId, conversationId) and then focus the card. 

3. Add 'in another thread' to the bar in that case. 

**Proof that it worked:** From another thread, click Review: the waiting thread opens with the first card focused. 

#### **CODE-56: Links written as references are not clickable** 

**Low** · confirmed · effort small · new 

Models sometimes put link addresses at the end of an answer, as in [guide][g]. Slate cuts the answer into separate pieces before formatting, so these show as raw brackets instead of links. 

- **Where:** `src/components/chat/markdown/splitBlocks.ts:6` , `src/components/chat/markdown/ Markdown.tsx:52` 

- **Seen:** 'See [the guide][g] first.' with the address in a later paragraph gave 0 links and the brackets as text. 

- **Fix:** Give each piece the link definitions of the whole answer. 

1. In Markdown(), collect lines of the form [name]: address that are outside code blocks. 

2. Append them to every piece that uses a reference. 

3. When none are found, change nothing, so streaming stays fast. 

- **Proof that it worked:** The example shows one working link to the address. 

#### **CODE-57: The edit box ignores the chosen send key** 

**Low** · confirmed · effort small · new 

Someone who set Ctrl+Enter as the send key presses Enter for a new line while editing an old message. The edit is sent at once and the later turns are put away. 

- **Where:** `src/components/chat/composer/MessageEditor.tsx:15` 

- **Seen:** Set the send key to Ctrl+Enter, changed the text in the edit box and pressed plain Enter: it was saved and sent. 

- **Fix:** Use the same rule as the message box. 

1. Read settings.ui.sendKey in MessageEditor. 

2. With 'ctrlEnter', send only when Ctrl or Cmd is held; otherwise let Enter add a line. 

- **Proof that it worked:** Test: with sendKey 'ctrlEnter', Enter does not call onSave and Ctrl+Enter does. 

Audit of Slate 

51 / 110 

#### **CODE-58: Rewind and Clear thread exist only as a setting** 

**Low** · confirmed · effort small · new 

Settings has 'Ask before clearing or rewinding a thread', but the app has no button or command for either. The finished code behind them is never used, so the setting has nothing to ask about there. 

- **Where:** `src/chat/chatController.ts:399` , `src/chat/chatController.ts:416` , `src/components/settings/ registry.ts:176` 

- **Seen:** Searched all source files: rewind() is called only by tests and clearThread() by nothing; no menu, button or command uses them. 

- **Fix:** Give both actions a way in, or change the text. 

1. Add 'Rewind to here' to the reply actions when there are later turns, calling ctl.rewind(). 

2. Add 'Clear thread' to the command palette, calling ctl.clearThread(). 

3. If they are not wanted, remove both functions and reword the setting. 

**Proof that it worked:** The setting's text matches an action a user can find and use. 

#### **CODE-63: A message waiting to be sent is lost when Slate closes** 

**Low** · confirmed · effort small · new 

A follow-up written while a reply is running waits in a queue. If Slate is closed or crashes before it is sent, the text is gone. Only the text in the input field is saved, and queuing empties that field. 

- **Where:** `src/store/persistence.ts:46` , `src/chat/chatController.ts:275` 

- **Seen:** Queued "my queued follow-up" and ran the save that belongs to closing: the saved drafts were empty. 

- **Fix:** Save the waiting text together with the draft. 

1. In snapshotOf(), store queued.text and the draft joined by an empty line, in the same order as restoreQueued(). 

2. Do the same in draftSignature(), so that queuing triggers a save. 

**Proof that it worked:** Queue a message during a reply, restart: its text is in the input field. 

#### **CODE-65: Warnings from the core after the start never reach the user** 

**Low** · confirmed · effort small · new 

When Slate finds a damaged conversation file later on, the core moves it aside and sends a notice saying where it went. The screen never listens for it. The user reads only "Could not load that conversation" and does not learn that the file still exists. 

- **Where:** `src/store/slices/chat.ts:180` , `src-tauri/src/lib.rs:229` 

- **Seen:** The event APP_NOTICE is sent in lib.rs. In src/ the name appears only in comments of the generated bindings; nothing subscribes to it. 

- **Fix:** Listen for the notice and show it. 

1. In AppShell, use useTauriEvent('APP_NOTICE', ...) and pass the message to pushToast with the tone danger and 8 seconds, as the start already does. 

**Proof that it worked:** Damage a conversation file while Slate runs and open that thread: a message names the place of the moved file. 

Audit of Slate 

52 / 110 

#### **CODE-66: Keyboard shortcuts do not work with Russian or Greek layouts** 

**Low** · confirmed · effort small · new 

With a Cyrillic or Greek keyboard layout active, Ctrl+K, Ctrl+B and all other letter shortcuts do nothing. Slate compares the letter typed, not the key pressed. 

**Where:** `src/lib/shortcuts.ts:45` 

- **Seen:** The K key with Ctrl gives "Mod+Л" in the Russian layout and "Mod+Κ" in the Greek one; neither matches "Mod+K". 

**Fix:** Use the physical key when the letter is not a Latin one. 

1. In eventToCombo(), if e.key is a single letter outside ASCII and e.code starts with "Key", use the letter from e.code. 

- **Proof that it worked:** A test: key "л" with code "KeyK" and Ctrl gives "Mod+K"; key "a" with code "KeyQ" gives "Mod+A". 

#### **CODE-67: Failed key move can lose cloud keys from old versions** 

**Low** · confirmed · effort small · new 

Someone who upgrades from an early version has cloud keys in the old storage. If moving them to the system's key store fails, they stay for another try. But adding or changing any provider before that overwrites the old list without the keys, and they must be typed in again. 

**Where:** `src/store/slices/cloud.ts:120` , `src/store/slices/cloud.ts:211` 

- **Seen:** Move refused by the key store: old key still there. Then one provider added: old key gone. 

- **Fix:** Keep keys that were not moved when the list is written. 

1. Let writeCloudProviders() add apiKey again for every entry still in legacyKeys. 

2. Remove each key from legacyKeys as soon as its own move worked, and show a message for the others. 

- **Proof that it worked:** A test with a refusing key store and one added provider: the old key is still in the storage. 

#### **CODE-68: Unused code and commands remain in the program** 

**Low** · confirmed · effort small · new 

Nine commands can be called from the window but no screen uses them, such as adding an attachment by path and searching all files. Several helpers are used by nobody or only by tests. Each open command is one more thing to protect. 

- **Where:** `src/shared/bindings.ts:9` , `src/lib/shortcuts.ts:94` , `src/hooks/useInert.ts:7` , `src/hooks/ useFocusReturn.ts:7` , `src/hooks/useNativeContextMenu.ts:20` , `src/lib/profiles.ts:93` , `src/lib/ commands.ts:81` 

- **Seen:** Compared all 65 commands and all exports with their uses. Never called: healthCheck, addAttachment, conversationList, diagnosticsBundle, grepSearch, voiceListVoices, startVoiceSession, stopVoiceSession, voiceInterrupt. 

**Fix:** Remove what has no plan, connect the rest. 

1. Check each name with a text search first, also as a raw command name: attachment_put and ollama_version are used that way and must stay. 

2. Take unused commands out of the list in lib.rs and create the bindings again. 

3. Delete the unused helpers and their tests. 

**Proof that it worked:** npm run typecheck, npm test and scripts/check-bindings.mjs pass, and a search finds a use for every command. 

Audit of Slate 

53 / 110 

#### **CODE-69: One terminal test cannot pass on a Mac** 

**Low** · confirmed · effort small · new 

A developer on a Mac sees the Rust tests fail although Slate is fine. The test takes the echo of its own command for the shell's answer, and then reads process details from a place that only Linux has. 

**Where:** `src-tauri/tests/pty.rs:149` , `src-tauri/tests/pty.rs:172` 

- **Seen:** Ran cargo test on a Mac: 350 passed, 1 skipped. kill_ends_child_and_background_job failed at pty.rs:167 with an empty number. 

- **Fix:** Make the test wait for the real answer and work on every Unix system. 

1. Wait until "bg=" is followed by a digit, not only for "bg=". 

2. Remove the debug line that reads /proc, and let alive() ask the system with signal 0 where /proc does not exist. 

**Proof that it worked:** cargo test --test pty passes on Linux and on a Mac. 

#### **CODE-79: Some terminal programs leave the screen broken after resize or Restart** 

##### **Low** · confirmed · effort small · new 

If a program stored the cursor position in a tall window and the window gets smaller, the next text is lost with an internal error. And Restart or Clear while a full-screen program runs keeps its hidden cursor, colours and scroll area, so the new shell looks broken. 

- **Where:** `src/components/terminal/VtScreen.ts:230` , `src/components/terminal/VtScreen.ts:305` , `src/ components/terminal/VtScreen.ts:114` , `src/components/terminal/TerminalView.tsx:161` 

- **Seen:** Stored the cursor in row 30, shrank to 10 rows, went back to it: "Cannot read properties of undefined". After clear() the cursor was still hidden, and seven lines showed as 1, 6, 7. 

- **Fix:** Keep the cursor inside the screen and reset on restart. 

1. Limit savedCursor to the present size when it is restored (ESC 8 and CSI u). 

2. Add reset(): main screen, cursor visible, default colours, full scroll area, normal mode. Call it in `restart` and for ESC c. 

- **Proof that it worked:** Tests for both cases: no error is thrown, and after reset() the seven lines appear in order with a visible cursor. 

#### **CODE-82: PDF and media previews show a note meant for the developers** 

**Low** · confirmed · effort small · new 

Whoever opens a PDF, video or sound file reads "Preview available after Task 4.3." Pictures in the project cannot be shown either. A user does not know what Task 4.3 is and cannot do anything from there. 

- **Where:** `src/components/preview/FilePreviewer.tsx:37` , `src/components/preview/FilePreviewer.tsx:69` 

- **Seen:** Opened manual.pdf: the pane showed exactly "Preview available after Task 4.3." 

- **Fix:** Use words for users and offer a way out. 

1. Replace both texts with "Slate cannot show this kind of file." 

2. Add a button "Copy path". 

3. Later, show project pictures through a Rust command that reads them within the project folder. 

**Proof that it worked:** Open a PDF: no text mentions a task number, and "Copy path" works. 

Audit of Slate 

54 / 110 

#### **CODE-84: The note on cut-off files gives impossible line counts** 

**Low** · confirmed · effort small · new 

For a file over 2 MB the preview says it shows one line more than exist, such as "3 of 2 lines", instead of how much is missing. The total counts only the part that was read, and the last line break is counted as a line. 

**Where:** `src/components/preview/FilePreviewer.tsx:83` , `src-tauri/src/services/workspace.rs:1067` 

- **Seen:** A cut-off file of two lines gave "Showing 3 of 2 lines. The rest is truncated." In the Rust code the total is counted after the cut at 2 MB. 

- **Fix:** Say what is certain. 

1. When the file is cut by size, show "Showing the first 2 MB of this file." 

2. For a range of lines, count without the last empty piece. 

**Proof that it worked:** Open a 3 MB text file: the note says that the first 2 MB are shown. 

#### **CODE-85: A leftover terminal colour file is used by nothing** 

**Low** · confirmed · effort small · new 

The file terminal/theme.ts holds a second copy of the terminal colours for a renderer that was never added. Whoever changes a colour there sees no effect; the real list is in the style file. 

**Where:** `src/components/terminal/theme.ts:20` , `src/components/terminal/terminal.module.css:3` 

- **Seen:** A search through src finds readTermTheme only where it is defined. 

- **Fix:** Remove the unused copy. 

1. Delete src/components/terminal/theme.ts. 

2. Bring it back only together with a renderer that needs it. 

**Proof that it worked:** After deleting it, npm run typecheck and the tests pass. 

#### **CODE-89: Retrying a failed model download does nothing** 

**Low** · confirmed · effort small · new 

After a failed download, typing the same name and pressing Pull empties the field and starts nothing. No message says that the failed line must be dismissed first. pullModel() stops when any line with that name exists, also a failed one. 

**Where:** `src/components/models/modelsRuntime.ts:69` , `src/components/models/ModelsView.tsx:205` 

- **Seen:** Downloaded "bad-model", which fails, and pulled it again: pull requests stayed at 1 and the field was empty. 

- **Fix:** Only block when a download of that name is still running. 

1. In pullModel(), change the check to: stop if the existing entry has no error. 

2. Add a "Retry" button beside "Dismiss" on a failed line. 

**Proof that it worked:** Pull bad-model twice: two pull_model calls, and the line goes from Failed to downloading. 

#### **CODE-90: The tool steps field turns 50 into 150** 

**Low** · confirmed · effort small · new 

Someone who clears "Max tool steps" and types 50 gets 150, so the agent may take three times as many steps as intended. The field jumps to 1 as soon as it is empty, and the new digits land behind it. 

**Where:** `src/components/settings/SettingsView.tsx:619` 

Audit of Slate 

55 / 110 

**Seen:** Started at 25, selected all, pressed Backspace: 1. Typed 50: 150. 

**Fix:** Keep what is typed in the field's own state, and save on leaving the field or on Enter. 

1. Use a draft text as the Ollama address field does. 

2. On commit, round and limit to 1 to 200; restore the old value when it is empty. 

**Proof that it worked:** Clear the field, type 50, press Tab: 50 is shown and saved. 

#### **CODE-91: Imported router and tool models are labelled as chat models** 

**Low** · confirmed · effort small · new 

Ollama adds ":latest" to names, so the imported slate-router and slate-tool models show the category "llm" in the model list. The label is looked up from the exact name without that ending. The made-up data used in tests has names without it, so no test notices. 

- **Where:** `src/components/models/format.ts:13` , `src-tauri/src/services/ollama_meta.rs:319` , `src/dev/ mockModels.ts:11` 

**Seen:** Listed slate-router:latest and slate-tool:latest as Ollama would: both rows said "llm". 

- **Fix:** Remove a trailing ":latest" before looking up the category. 

1. In modelCategory(), start with name.replace(/:latest$/, ''). 

2. Give the models in src/dev/mockModels.ts the ending ":latest", as Ollama does, and correct the tests that then fail. 

- **Proof that it worked:** modelCategory('slate-router:latest') returns router and modelCategory('slate-tool:latest') returns tool. 

#### **CODE-92: Cloud models appear as internal codes on three screens** 

**Low** · confirmed · effort small · new 

With a cloud model as default, the Session panel, Settings > Models and the profile list show a code such as "cloud:cp-my25wpf2-1:my-model" instead of the provider's name and the model. The code is meant for storage only. 

- **Where:** `src/components/telemetry/SessionPane.tsx:54` , `src/components/settings/SettingsView.tsx:224` , `src/components/settings/SettingsView.tsx:718` 

- **Seen:** Chose a cloud model as default and opened the three screens: all showed the code. 

- **Fix:** Use the existing modelLabel() function on all three. 

1. In SessionPane, show info.label. 

2. In Settings > Models and in the profile list, pass the id through modelLabel(state, id). 

- **Proof that it worked:** With provider Acme and model m as default, all three places show "Acme · m" and none shows "cloud:". 

#### **CODE-95: With reduced motion, the delete button looks finished too early** 

**Low** · confirmed · effort small · new 

People who use reduced motion see the hold bar full after about 0.15 seconds, although they must hold for 0.65. They let go and nothing is deleted. A general rule shortens every transition to 120 milliseconds, this progress bar included. 

- **Where:** `src/primitives/HoldToConfirm.module.css:11` , `src/design/motion.css:20` , `src/design/ motion.css:34` 

- **Seen:** Measured during a hold: with reduced motion the bar was at 69% after 79 ms and 100% after 146 ms; with full motion at 98% after 546 ms. Released at that point, nothing was confirmed. 

Audit of Slate 

56 / 110 

**Fix:** Let the bar show the real progress in reduced motion too. 

1. In motion.css, in both reduced-motion blocks, add a rule for the [data-holding] fill: transition-duration: var(-hold-ms) !important. 

2. Give the fill span a data attribute, so that the global file can address it. 

3. Use a linear timing for the fill, so that it does not look almost done halfway. 

**Proof that it worked:** With data-motion="reduce", hold for 300 ms and read the width of the bar: it is near half, not full. 

#### **CODE-96: Closing a menu loses the keyboard position in narrow windows** 

**Low** · confirmed · effort small · new 

In a window up to 1060 pixels wide with a side panel open, a keyboard user who closes the profile menu with Escape is thrown back to the start of the page. The menu keeps its focus return only when no other layer is open, and there the side panel counts as one. 

- **Where:** `src/primitives/Menu.tsx:48` , `src/components/layout/LeftDrawer.tsx:42` 

- **Seen:** At 1024x700 with Files open: profile menu opened with Enter, closed with Escape, focus was on BODY. With the panel closed, or at 1440x900, focus was back on the profile button. 

- **Fix:** Block the focus return only when a layer was opened from the menu itself. 

1. In Menu.tsx, remember stack.size when the menu opens, before its own layer is added. 

2. In onCloseAutoFocus, call preventDefault only when stack.size is larger than that number. 

- **Proof that it worked:** Repeat the steps at 1024x700: after Escape, document.activeElement is the button "Profile: Personal". The LayerStack tests still pass. 

#### **CODE-101: Setup check and model import cannot succeed for other people** 

**Low** · confirmed · effort small · new 

A newcomer who follows the setup guide always ends with errors. The check demands four models, but two of them (router and tool) come only from files named like the author's, with no download as for the others. The guide elsewhere treats these two as optional. 

- **Where:** `scripts/preflight.sh:51` , `scripts/preflight.ps1:57` , `scripts/import-local-models.sh:205` , `scripts/import-local-models.ps1:206` , `docs/SETUP.md` 

- **Seen:** Ran the import with an empty model folder and a stand-in for Ollama: router and tool ended with "not imported". The check then reported both as FAIL. Also, preflight.sh accepts Node 22.0, while preflight.ps1 and package.json require 22.12. 

- **Fix:** Treat the router and tool models as optional. 

1. In both preflight scripts, use warn instead of bad for slate-router and slate-tool. 

2. In both import scripts, when no file is found and there is no fallback, print "skipped, optional" and do not count a failure. 

3. In preflight.sh, compare the full Node version with 22.12 through ver_ge. 

- **Proof that it worked:** With an empty model folder and working downloads, the import ends with code 0 and the check shows two warnings and no FAIL for models. 

Audit of Slate 

57 / 110 

#### **CODE-102: A damaged checksum list lets model files through unchecked** 

**Low** · confirmed · effort small · new 

If MANIFEST.json is broken, the Linux and Git Bash import installs the model anyway and says only that it has no entry. Someone who relies on the check to catch a damaged or swapped file is not protected. The script treats an unreadable list like a missing entry. 

**Where:** `scripts/import-local-models.sh:115` , `scripts/import-local-models.sh:117` 

- **Seen:** Put a MANIFEST.json with invalid content beside a made-up model file: an error trace appeared, then "no manifest entry, not verified", and the model was created. 

- **Fix:** Stop when the list exists but cannot be read. 

1. In verify_file, after the test for rc 2, add: if rc is not 0, print "MANIFEST.json cannot be read" and return 1. 

2. In import-local-models.ps1, in the catch around ConvertFrom-Json, call Add-Fail and exit 1 instead of only warning. 

- **Proof that it worked:** Run the import with an invalid MANIFEST.json: it refuses the file and ends with code 1. With --skip-verify it continues. 

#### **CODE-104: Signing certificate would be visible to every build step** 

##### **Low** · confirmed · effort small · new 

Once you store a signing certificate, every program in the release build can read it and its password, including install scripts of all npm packages. One bad package could then sign software in your name. Releases are unsigned today, so nothing is exposed yet. 

**Where:** `.github/workflows/release.yml:21` , `.github/workflows/release.yml:38` 

- **Seen:** Both secrets are set under env of the whole job, and npm ci and the build run in that job. docs/RELEASEPLAN.md records the 0.5.0 release as unsigned. 

- **Fix:** Hand the secrets only to the steps that sign. 

1. At job level, keep only a yes/no value: HAS_CERT: ${{ secrets.WINDOWS_CERT_PFX_BASE64 != '' }} 

2. Use env.HAS_CERT `==` 'true' in the conditions. 

3. Put WINDOWS_CERT_PFX_BASE64 under env of the decode step only, and WINDOWS_CERT_PASSWORD under env of the two signing steps only. 

4. Decode the file right before each signing and delete it after, because the installer build runs in between. 

- **Proof that it worked:** In release.yml, neither secret appears under the job's env, and a run without secrets still produces SlateSetup.exe. 

#### **CODE-59: Repeated edits can double a thread's size each time** 

##### **Low** · confirmed · effort medium · new 

Each edited prompt keeps the old branch as text packed inside text. Editing earlier and earlier messages packs it 

again and again, and the size doubles every time. A few dozen such edits could make a thread too large to save or open. 

**Where:** `src/chat/messages.ts:109` , `src/chat/messages.ts:120` 

- **Seen:** A 7 KB thread of 12 questions, edited from the last question to the first: 48 KB after 7 edits, 327 KB after 10, 1.28 MB after 12. 

- **Fix:** Store versions as data, not as text inside text. 

1. Give messages a field that holds the version objects directly, in Rust and TypeScript. 

2. Raise the conversation version and convert old threads when they are read. 

Audit of Slate 

58 / 110 

3. Add a test with 12 nested edits that stays under 100 KB. 

**Proof that it worked:** The 12-edit test ends below 100 KB, and an old thread still switches versions. 

#### **CODE-81: The file tree hides failures and forgets which folders were open** 

**Low** · confirmed · effort medium · new 

A folder that cannot be read opens as if it were empty, without a message. Folders with more than 5,000 entries are cut off silently. And going from Files to Threads and back closes every opened folder, so people have to find their 

place again. 

- **Where:** `src/components/files/useFileTree.ts:50` , `src/components/files/useFileTree.ts:60` , `src-tauri/ src/services/workspace.rs:956` 

- **Seen:** A folder that answered "permission denied" showed as open, with no message. After switching the pane away and back, the opened folder src was closed. The 5,000 limit was read in the code. 

- **Fix:** Say what is missing, and remember the open folders. 

1. Keep an error for each folder and show a row "Could not read this folder · Retry" under it. 

2. Return a flag when MAX_DIR_ENTRIES is reached and show "More files not shown". 

3. Keep `expanded` per tab in the store and load those folders again on return. 

**Proof that it worked:** Open src, switch to Threads and back: src is still open. A folder without permission shows a message. 

#### **CODE-93: The stand-in backend accepts what the real core refuses** 

**Low** · confirmed · effort medium · new 

The browser tests run against a made-up backend that is kinder than the real one, so they pass on mistakes users would meet. It saves any settings, never reports a missing key in the catalog, and answers a second message in the same tab with "busy" where the core stops the first. 

- **Where:** `src/dev/mockBackend.ts:149` , `src/dev/mockBackend.ts:215` , `src/dev/mockBackend.ts:66` , `srctauri/src/state.rs:147` , `src-tauri/src/services/workspace.rs:314` 

- **Seen:** Compared both sides: 10 of 65 commands have no stand-in, among them the terminal, file search and adding attachments. An invalid combination of settings was accepted. 

- **Fix:** Give the stand-in the core's rules where they decide what a user sees. 

1. In update_settings, refuse a remote address without allowRemoteOllama, a query in the address, and steps that are not whole numbers from 1 to 200. 

2. In provider_catalog, take hasKey from the stored secrets, and return the "no API key" error on discovery. 

3. In streamChat, cancel the earlier stream in place of "Busy". 

4. Add a test that compares the command names in bindings.ts with the stand-in's, with a written list of exceptions. 

Do this after CODE-7, or its tests will fail. 

**Proof that it worked:** A browser test that switches remote off with a remote address set fails without the repair and passes with it. 

Audit of Slate 

59 / 110 

#### **CODE-97: Button hints in the image viewer appear behind the window** 

**Low** · confirmed · effort medium · new 

Whoever rests the mouse on Zoom in, Zoom out or Reset in the full-screen image viewer sees no hint and no shortcut. Hints are drawn at the end of the page, while the viewer sits in the browser's top layer above everything. A menu or popover used inside a dialog would be hidden and unusable the same way. 

- **Where:** `src/primitives/Tooltip.tsx:30` , `src/primitives/Popover.tsx:26` , `src/primitives/Menu.tsx:38` , `src/overlays/ImageViewer.tsx:95` 

- **Seen:** At 1440x900 the hint "Zoom in" existed at 1135,83, inside the viewer's area, but the element visible at that point was the viewer. The test for a popover in a dialog passes because its simulated browser has no layers. 

- **Fix:** Draw floating parts inside the dialog that is open. 

1. In Dialog.tsx, provide the dialog element through a React context. 

2. In Tooltip, Popover, Menu and the submenu part of menuItems.tsx, pass that element as container to the Radix Portal; without a dialog, leave it undefined. 

3. Check that .dialog, which has overflow: hidden, does not cut hints off; allow overflow for the viewer if it does. 

- **Proof that it worked:** Open an image full screen and rest on Zoom in: document.elementFromPoint at the middle of the hint returns the hint. 

#### **CODE-31: Some compatible providers may fail because of an empty error field** 

**Low** · unconfirmed · effort small · new 

With an OpenAI-compatible provider that adds an empty error field to every message, each answer would stop at once with 'the provider rejected the request'. Slate treats the field's presence as an error, even when it is empty. A test with the providers users actually connect settles it. 

- **Where:** `src-tauri/src/services/provider.rs:213` 

- **Seen:** In the rebuilt stream reader, a normal message with "error": null ended the stream with an error before any text appeared. Whether a real provider sends this was not checked. 

- **Fix:** Treat only a filled error field as an error. 

1. Ignore the field when its value is null. 

2. Add a test with such a message. 

**Proof that it worked:** Send a stand-in answer with an empty error field. The full text appears. 

#### **CODE-64: Closing can finish before the last conversation is written** 

**Low** · unconfirmed · effort small · new 

On closing, Rust waits for the first "tabs saved" signal. If a planned save of the tabs runs while the conversation is still being written, the window closes too early and the last change can be missing. Running it on Windows with a slow disk settles whether text is really lost. 

- **Where:** `src/store/persistence.ts:114` , `src-tauri/src/commands/workspace.rs:32` , `src-tauri/src/ lib.rs:310` 

- **Seen:** With a conversation save of 300 ms and a tab save planned at 100 ms, the signal came before the conversation was finished. In Rust, any save_workspace call sends that signal. 

- **Fix:** Give the closing its own signal. 

1. Add a command flush_done that calls notify_saved(), and remove that call from save_workspace. 

2. In persistence.ts, call it at the end of the FLUSH_REQUESTED handler, after flushAll(true). 

3. Create bindings.ts again with the project's own command. 

Audit of Slate 

60 / 110 

**Proof that it worked:** A test with a slow conversation save and a planned tab save: flush_done comes after both. 

#### **CODE-103: A badly formatted installer still passes the Windows check** 

**Low** · unconfirmed · effort small · new 

The step that should reject unformatted installer code probably never does. It runs two commands in PowerShell, and GitHub looks only at the result of the last one. What settles it: a test branch with one wrongly indented line in installer/src. 

**Where:** `.github/workflows/ci.yml:39` 

- **Seen:** Read in the workflow: cargo fmt --check comes first, cargo clippy last, in one step without checking the first result. PowerShell does not stop when a program returns an error code. Not run: there is no Windows here. 

- **Fix:** Give each command a step of its own. 

1. Move cargo fmt --manifest-path installer/Cargo.toml --check into a separate step with the same condition for Windows. 

2. Leave the variable and cargo clippy in the old step. 

- **Proof that it worked:** A branch with one wrongly indented line in installer/src turns the Windows job red. 

#### **CODE-108: Letters with accents may arrive garbled from Windows commands** 

**Low** · unconfirmed · effort small · new 

Older Windows shells do not write their output in the modern text format that Slate expects. Names and messages with accents could then reach the assistant with wrong characters, and it may use a wrong file name. Listing a folder with "é" in a name on Windows 11 settles it. 

- **Where:** `src-tauri/src/services/agent/tools/shell.rs:128` , `src-tauri/src/services/shell_policy.rs:37` 

- **Seen:** The output is always decoded as UTF-8 with replacement characters. The command that starts PowerShell does not set an output encoding. 

- **Fix:** Ask PowerShell for UTF-8 output. 

1. In shell_wrap(), put [Console]::OutputEncoding=[Text.Encoding]::UTF8; before the command. 

2. Keep this out of the text on the approval card's allowlist check. 

- **Proof that it worked:** On Windows 11, list a folder that holds a file named café.txt: the result shows the name correctly 

### **UI and feel** 

#### **UI-1: Approve in the Review panel also runs commands it does not show** 

**High** · confirmed · effort small · new 

Someone reads a diff and presses the white Approve button. Slate then allows every waiting agent request in that tab, including terminal commands. The panel only says "Waiting for approval · 2 calls", not what they are, not even that one was marked as untrusted. 

- **Where:** `src/components/changes/SessionChanges.tsx:65` , `src/components/changes/ SessionChanges.tsx:126` , `src/components/changes/SessionChanges.tsx:135` 

- **Seen:** With one earlier edit listed and two requests waiting (an edit and `npm test` ), one click on Approve sent "allow once" for both. Same at 1440 and 1024 px. The panel never named the command. The agent was a standin. 

- **Fix:** Let the Review panel never approve a request that it does not show. 

Audit of Slate 

61 / 110 

1. In `approve()` , remove the loop that calls `respondApproval` for every entry in `pending` . 

2. Next to "Waiting for approval", add a Review button that closes the panel on narrow windows and moves to the oldest approval card, as `focusOldest` in ActivityTray.tsx does. 

3. Do UI-12 at the same time: it changes the same button. 

- **Proof that it worked:** Have one edit listed and a command waiting, use the Review panel's buttons: the command stays waiting until its own card is approved. A test expects no `agent_resolve_approval` call. 

- **Second check:** One click on Approve sent "allow once" for an edit and for `npm test` ; the panel named neither. With the fix, no approval was sent and Review led to the waiting card. The agent was a stand-in. 

#### **UI-3: New questions and answers often appear below the visible part of the chat** 

**Medium** · confirmed · effort small · new 

After sending a message, the chat often stays at the old answer. The new question, the whole reply, or an error such as "Ollama is not running" arrives out of sight, so it looks as if nothing happened. Older messages briefly get a placeholder height, which throws off the automatic scrolling. 

- **Where:** `src/components/chat/Message.module.css:16` , `src/components/chat/MessageList.tsx:43` , `src/ components/chat/MessageList.tsx:51` , `src/components/chat/MessageList.tsx:58` 

- **Seen:** Eight messages in a row: four replies stayed out of view, 654 px at 1440 and 842 px at 1024. With the placeholder rule ( `content-visibility` ) switched off: none of eight. 

- **Fix:** Keep the chat at the bottom until the reader scrolls up. 

1. In MessageList, watch the inner list with a ResizeObserver and scroll to the bottom at every change of height while `following.current` is true. 

2. In onScroll, set `following.current` to false only shortly after a wheel, touch, key or pointer action by the reader on the list. 

3. In onScroll, set it to true again whenever the distance to the bottom is under 48 px. Otherwise the chat never follows again after the reader scrolls back down. 

4. Show the Latest button only while `following.current` is false. 

5. Leave `content-visibility: auto` in place: the fix works with it, and long chats need it. 

- **Proof that it worked:** Send eight messages one after another at 1440x900 and 1024x700: after each, the distance to the bottom is under 48 px. Add this as a browser test. 

- **Second check:** 7 of 32 replies ended out of view, by 339 to 725 px, at both window sizes. The Latest button appeared where checked. With the fix, 0 of 24, and scrolling up still let go. 

#### **UI-6: In voice mode the Space key does not press the selected button** 

**Medium** · confirmed · effort small · new 

Someone who moves to Mute or "Speak replies" with the keyboard and presses Space gets an interruption instead. Mute seems broken while the microphone stays on. The view catches every Space except in text fields. 

- **Where:** `src/components/voice/VoiceStage.tsx:97` 

- **Seen:** Selected Mute and pressed Space: `voice_cancel` was sent, not mute. Audio settings did not open, and the "Speak replies" switch stayed on. Enter works. 

- **Fix:** Leave Space alone on controls. 

1. In `onKey` , before the Space branch, return when `(e.target as HTMLElement).closest('button, input, [role="switch"], [role="radio"]')` finds something. 

2. Add a test for Space on Mute. 

Audit of Slate 

62 / 110 

**Proof that it worked:** Tab to Mute, press Space: the microphone is muted. With nothing selected, Space interrupts. 

#### **UI-12: Review says "Approved · applying 1 file" when nothing is applied** 

**Medium** · confirmed · effort small · new 

Edits are on disk before they reach the Review panel. Pressing Approve with nothing waiting still shows "applying", and the message never ends. The button then stays off, also when new calls wait. Users cannot tell whether their files are saved. 

- **Where:** `src/components/changes/SessionChanges.tsx:67` , `src/components/changes/ SessionChanges.tsx:127` , `src/components/changes/SessionChanges.tsx:135` 

- **Seen:** With no waiting calls, Approve gave "Approved · applying 1 file", unchanged 3 seconds later. After a new request the panel said "Waiting for approval · 2 calls" while Approve was disabled. Same at 1440 and 1024 px. 

- **Fix:** Make the footer say what it does: the files are already saved, and the user can keep or revert them. 

1. Fix UI-1 first. 

2. Rename Approve to "Mark as reviewed" and Reject to "Revert all". 

3. Replace the text "Approved · applying N files" with "Reviewed · N files". 

4. Drop the "Changes" button, which only scrolls to the top. 

- **Proof that it worked:** With no waiting calls, press the main button in Review: the text says reviewed, never applying, and a later change can be marked again. 

#### **UI-13: Copy, Edit, Retry and rating buttons are nearly invisible at rest** 

**Medium** · confirmed · effort small · new 

The actions under each message are drawn at 35% strength until the mouse is over the message. In all 12 themes that is far below what people with weak sight, a poor screen or bright light can read, so they do not know the actions exist. 

- **Where:** `src/components/chat/Message.module.css:64` , `src/components/chat/Message.module.css:155` 

- **Seen:** Measured contrast of "Copy message" and "Edit": 1.69 to 1.93 to 1 in the 12 themes. Text needs 4.5 to 1. With the mouse over the message the strength is full. 

- **Fix:** Keep the actions quiet by color, not by transparency. 

1. Remove opacity: .35 from .actions and .actionsUser, and the hover rule that sets it back to 1. 

2. Let the labels use var(--text-muted), as .act already does. 

3. If they are too loud, hide the word and keep the icon with its label, not the other way round. 

- **Proof that it worked:** An automatic contrast check on a finished chat reports no failure for these buttons in any of the 12 themes. 

#### **UI-19: At small window sizes an approval can be given unseen** 

**Medium** · confirmed · effort small · new 

At 1024 px the open Files or Threads panel lies over the chat. The review shortcut moves the keyboard to the approval card behind it, so Enter allows an action that is covered. The Escape that should deny it closes the panel instead. 

- **Where:** `src/components/chat/ActivityTray.tsx:12` , `src/components/chat/ActivityTray.tsx:32` , page chat with the Files panel open at 1024x700 

- **Seen:** Files panel open, two actions waiting. Ctrl+Shift+A, then Enter: the panel stayed open over the card and the count went from 2 to 1. Escape then closed the panel and denied nothing. 

Audit of Slate 

63 / 110 

**Fix:** Close the covering panel before moving to the card. 

1. In focusOldest, if a side panel is shown as an overlay, close it first through the store. 

2. Focus the card once the panel is gone. 

3. While an overlay panel is open, keep the chat behind it out of reach with inert, as the closed panels already are. 

**Proof that it worked:** At 1024x700 with Files open, press Ctrl+Shift+A: the panel closes, the card is fully visible and has the focus. Escape then denies it. 

#### **UI-20: After a decision the transcript no longer says which command ran** 

**Medium** · confirmed · effort small · new 

Once a terminal command is approved or rejected, the conversation shows only the project folder, not the command. Nobody can look back at what they allowed or refused. The row prefers the folder over the command text. 

**Where:** `src/components/chat/ToolCallBlock.tsx:21` , `src/components/chat/ToolCallBlock.tsx:75` 

- **Seen:** The card said npm test -- --run src/App.test.tsx. After Deny the transcript read: run_terminal_command, /home/dev/slate-demo, Rejected. After Approve it was the same with Done. The command was nowhere on the screen. 

**Fix:** Show the command for command rows. 

1. In callSummary, check argv and command in argumentsJson first when the tool is run_terminal_command or run_shell, and join them with argvText. 

2. Keep resolvedTarget for files, and show the folder of a command as a second, quieter text. 

3. Use the same summary in the Approved and Rejected line. 

**Proof that it worked:** Approve one command and deny another: both rows still show the full command line, also after the thread is reopened. 

#### **UI-21: Arrow keys do not work in the model list** 

**Medium** · confirmed · effort small · new 

Someone choosing a model with the keyboard opens the list, presses arrow down and Enter, and keeps the old model. The list tells screen readers it is a listbox, which promises arrow keys, but it holds ordinary buttons that only Tab reaches. 

- **Where:** `src/components/chat/ModelPicker.tsx:16` , `src/components/chat/ModelPicker.tsx:63` , `src/ components/chat/ModelPicker.tsx:87` 

- **Seen:** Opened with Enter, arrow down three times, Enter: the model was still slate-chat and the focus had not moved. A mouse click on the second entry chose slate-vision. An automatic accessibility check reports buttons nested inside options. 

- **Fix:** Give the list the keys that it promises. 

1. Use the Radix menu with radio items that the title-bar menus already use, one group for local models and one for each provider. 

2. Put the focus on the current model when it opens. 

3. Remove role=listbox and role=option from the old markup. 

**Proof that it worked:** Focus the model button, press Enter, arrow down, Enter: the button names the next model. The accessibility check no longer reports nested-interactive. 

Audit of Slate 

64 / 110 

#### **UI-25: The Esc key shown for Deny stops the whole run instead** 

**Medium** · confirmed · effort small · new 

When an approval appears, the cursor stays in the message box. The card says "Deny Esc" and "Approve Enter", but these keys work only after the card is focused. Esc in the message box stops the whole agent run, so work is cut off when someone only wanted to refuse one step. Enter does nothing. 

- **Where:** `src/components/chat/ToolApprovalCard.tsx:29` , `src/components/chat/ToolApprovalCard.tsx:77` **Seen:** Two approvals waiting, focus in the message box. One press of Esc: both cards gone, the reply marked "Stopped", nothing recorded as refused. The same at 1440 and 1024 px. 

- **Fix:** Make the keys do what the card says, or do not show them. 

1. Show the key hints on a card only while that card has focus. 

2. While an approval waits and the message box is empty, let Esc move focus to the oldest card instead of stopping the run. 

3. Keep Stop on its button, and on Esc when nothing waits. 

**Proof that it worked:** With an approval waiting and an empty message box, press Esc: the run goes on and the card has focus. Esc again: only that step is refused. 

#### **UI-26: Starter prompts ask about a project when none is open** 

**Medium** · confirmed · effort small · new 

The first screen offers "Audit this repo", "Refactor a component" and "Debug a failing test" before a folder is open. Sent like that, the question goes to plain chat, which cannot read files. A newcomer gets an answer about a project the model never saw, and no hint that a folder is missing. 

- **Where:** `src/components/layout/ChatStage.tsx:27` , `src/chat/chatController.ts:188` 

- **Seen:** On a fresh start "Audit this repo" filled the message box and Send became active, without a word about a folder. By the code the agent needs a folder or an action word, and none of the three texts matches that rule. **Fix:** Ask for the folder first. 

1. Without a folder, show one main button "Open a project folder" above the prompts. 

2. When a prompt is clicked without a folder, open the folder dialog, then fill in the text. 

3. Offer one prompt that works without a folder. 

**Proof that it worked:** Fresh start, click "Audit this repo": the folder dialog opens, and after choosing a folder the reply starts with files being read 

#### **UI-34: Reverting one change is final, reverting all is not** 

**Medium** · confirmed · effort small · new 

Reverting one hunk or one file throws the agent's work away for good, while "Revert all" first saves a checkpoint to return to. So the smaller, more frequent action is the riskier one. Only the function for everything makes the checkpoint. 

- **Where:** `src/components/changes/changesApi.ts:40` , `src/components/changes/changesApi.ts:53` , `src/ components/changes/SessionChanges.tsx:56` 

- **Seen:** The dialog for a hunk says "This cannot be undone", the one for all promises a checkpoint. In the code, revert_file and revert_hunk overwrite the file, and no command puts a reverted change back. 

- **Fix:** Give the small reverts the same safety net. 

1. In confirmRevertFile and confirmRevertHunk, call createCheckpointQuiet first, and stop with a message if it fails, as revertAll does. 

Audit of Slate 

65 / 110 

2. Change the dialog text to say that a checkpoint is saved. 

**Proof that it worked:** Revert one hunk, then restore the new checkpoint in History: the hunk is back 

#### **UI-2: Reject on "Last turn" undoes the whole session** 

**Medium** · confirmed · effort medium · new 

With "Last turn" selected, the panel shows only the latest edits. Reject then undoes all edits of the conversation, also earlier work the user wanted to keep. The question names only the number of files on screen. The checkpoint made first allows recovery, if the user notices. 

- **Where:** `src/components/changes/SessionChanges.tsx:52` , `src/components/changes/ SessionChanges.tsx:59` , `src-tauri/src/services/snapshots.rs:367` 

- **Seen:** Two turns, two edits. "Last turn" showed 1 file, the question said "1 file will be restored". Afterwards both edits were gone. The Rust core also undoes every change of the conversation; it receives no turn. 

- **Fix:** Undo exactly what the list shows. 

1. In `revertAll()` , when `scope` is `turn` , call `revert_file` for each change in `list` , newest first, and stop with a message at the first conflict. Keep `revert_session` for "This session". 

2. Let the question say which: "Revert the last turn?" or "Revert the whole session?". 

3. Count different file paths, not changes: two edits of one file now read "2 files". 

- **Proof that it worked:** Make two turns with one edit each, choose "Last turn", Reject, confirm: the first turn's edit is still listed and still in the file. 

- **Second check:** "Last turn" showed 1 file, but Slate was told to revert the whole conversation, and the Rust core does so. With the fix, only the last edit was reverted and the earlier one stayed. The backend was a stand-in. 

#### **UI-4: Voice mode hides approval requests, and Enter can approve one unseen** 

**Medium** · confirmed · effort medium · new 

If a spoken request makes the agent ask for permission, the full-screen voice view only says "Thinking…", so the user waits for nothing. The view does not hold the keyboard either: Tab and Ctrl+Shift+A reach the hidden page, where Enter approves an edit nobody saw. 

- **Where:** `src/components/voice/VoiceStage.tsx:162` , `src/components/voice/VoiceStage.tsx:230` , `src/ components/chat/ActivityTray.tsx:32` 

- **Seen:** Voice open, said "rename the counter state in App" (stand-in microphone and agent): two approvals waiting, screen says "Thinking…". Ctrl+Shift+A, then Enter, sent "allow once" with the voice view still covering everything. 

- **Fix:** Show waiting approvals in voice mode and keep the keyboard inside it. 

1. In VoiceStage, when `st.approvals` has entries, show "Slate needs your approval" and a Review button that minimizes the stage and focuses the oldest card. 

2. Make the page behind `inert` while the stage is open and not minimized. 

3. In ActivityTray, let Ctrl+Shift+A minimize the stage first. 

- **Proof that it worked:** With voice open and an approval waiting, the stage names it. Tab goes round inside the stage only. Ctrl+Shift+A makes the card visible before Enter can approve it. 

Audit of Slate 

66 / 110 

#### **UI-5: Keyboard users must press Tab up to 27 times; F6 does nothing** 

**Medium** · confirmed · effort medium · new 

Ctrl+1, 2 and 3 open a panel but leave the keyboard where it was. F6 is documented for jumping between areas and is not built. After opening a folder or closing a right-click menu the position is lost. On a thread, Shift+F10 opens a general menu without Delete. 

- **Where:** `docs/SHORTCUTS.md:25` , `src/components/layout/AppContextMenu.tsx:48` , `src/components/layout/ LeftDrawer.tsx:36` , `src/components/files/FilesPane.tsx:21` 

- **Seen:** By keyboard only: 15 Tabs from Ctrl+3 to "Open folder", 11 to the file tree, 27 from the message box to a thread. F6 changed nothing. The focus was on the page itself after both actions. 

- **Fix:** Move the keyboard to where the user just went. 

1. When a shortcut opens a pane, focus its first item: thread, checkpoint or file row. 

2. After opening a folder, focus the tree. 

3. Build F6 and Shift+F6 over rail, drawer, chat, inspector and terminal. 

4. In AppContextMenu, for an element inside `[data-context-menu]` , send that element a `contextmenu` event so its own menu opens, and give the focus back on close. 

**Proof that it worked:** Without a mouse: Ctrl+3, Enter on a folder button, arrow to a file, Enter. Shift+F10 on a thread offers Delete session. F6 reaches the message box from everywhere. 

#### **UI-7: The thread filter shows threads that do not match** 

**Low** · confirmed · effort small · new 

Searching "test" also brings up "Migrate to SQLite". The filter accepts the letters anywhere in this order, even spread over a whole sentence. It also looks only at the title and the last message, so a word from the middle of a conversation is not found. 

- **Where:** `src/components/threads/ThreadsPane.tsx:113` , `src/lib/fuzzy.ts:8` 

- **Seen:** 20 threads: "test" gave 6, only one with that word. "react" also gave "Refactor the billing module". "login" matched a text that does not contain it. 

- **Fix:** Match whole pieces of text here, not scattered letters. 

1. In ThreadsPane, split the search into words and keep a thread when every word is contained in title or preview. 

2. Leave `fuzzyScore` for the command palette, where names are short. 

**Proof that it worked:** With threads "Write tests for parser" and "Migrate to SQLite", "test" shows only the first. 

#### **UI-8: Ctrl+J opens the terminal but does not close it again** 

**Low** · confirmed · effort small · new 

The panel takes the keyboard when it opens. Pressing Ctrl+J again sends a line feed to the shell, which can run a 

half-typed command there. Only `Ctrl+`` closes it, and that key is missing in the shortcut list. 

- **Where:** `src/components/terminal/TerminalView.tsx:207` , `src/components/layout/BottomTerminal.tsx:62` , `src/overlays/ShortcutsSheet.tsx:9` 

- **Seen:** Ctrl+J twice: the panel stayed open and the shell received a line feed. `Ctrl+`` closed it. The list and the View menu name only Ctrl+J. 

- **Fix:** Let the terminal pass on its own toggle key. 

1. In `onKeyDown` in TerminalView.tsx, return for Ctrl+J as is done for `Ctrl+`` . 

2. Add `Ctrl+` to `contextKeys`` in ShortcutsSheet.tsx and to docs/SHORTCUTS.md. 

Audit of Slate 

67 / 110 

**Proof that it worked:** Ctrl+J twice opens and closes the terminal, and the shell receives nothing. The shortcut list shows `Ctrl+`` . 

#### **UI-9: While dictating, almost nothing shows that the microphone is on** 

**Low** · confirmed · effort small · new 

Dictation is marked only by a slightly lighter button. There is no "Listening", and no words appear until a phrase is finished. The microphone also stays on after the message is sent, and Esc does not stop it. 

**Where:** `src/components/chat/PromptCapsule.tsx:240` , `src/components/chat/Composer.module.css:54` 

- **Seen:** Stand-in microphone: with half a phrase recognised the message box showed nothing. After Enter sent the message, the button still said "Stop dictation". No status text for screen readers. 

- **Fix:** Show that Slate is listening. 

1. While `dictatingOwner` is true, show a line "Listening…" with the partial text above the buttons, with `role="status"` . 

2. Stop dictation when the message is sent and on Esc. 

**Proof that it worked:** Start dictation: "Listening…" and the partial words are visible. Enter or Esc turns the microphone off. 

#### **UI-10: The voice mode button is almost invisible in the dark theme** 

**Low** · confirmed · effort small · new 

The standard look is dark, and there the round voice icon next to the microphone nearly disappears. Its dots are drawn at about a third of their strength, so new users will not find voice mode. 

- **Where:** `src/components/chat/PromptCapsule.tsx:254` , page start screen at 1440 px, dark theme 

- **Seen:** Measured: dots with 32% opacity on the message box give a contrast of about 1.8 to 1. Controls need 3 to 1. It is readable in the light theme. 

- **Fix:** Draw the resting icon at full strength. 

1. For the `voice-orb` icon, when paused, set the opacity of its dots to 1, and use lower values only while it moves. 

**Proof that it worked:** In the dark theme the icon at rest has a contrast of at least 3 to 1. 

#### **UI-11: README shows an empty, outdated screen and no hardware needs** 

**Low** · confirmed · effort small · new 

The only picture on the project page is an empty window from an older version. Visitors do not see what makes Slate special, the approval and the review of changes. Nothing says how much graphics memory or disk space a local model needs. 

**Where:** `README.md:25` , `README.md:62` 

- **Seen:** Rendered the page and compared: the picture has a "TODAY" heading and fonts that the app no longer has. Good pictures of an approval and a review lie unused in docs/screenshots. 

- **Fix:** Show the product at work and say what it needs. 

1. Make new screenshots with version 0.5.0 and use the approval one (docs/screenshots/03-agentapproval.png) at the top. 

2. Under "Get Slate", add one line: Windows version, graphics memory and disk space for the suggested model. 

**Proof that it worked:** The top picture shows an approval in today's look, and "Get Slate" names memory and disk space. 

Audit of Slate 

68 / 110 

#### **UI-14: Small grey text is too faint in nine of twelve themes** 

**Low** · confirmed · effort small · new 

Line numbers in changes, thinking times and the terminal status are slightly harder to read than the accepted minimum in every theme except Dark, OLED and Light. The faint text color was matched to the main surface, not to the raised rows on which it also stands. 

- **Where:** `src/design/themes.css:163` , `src/design/themes.css:188` , `src/design/themes.css:313` , `src/ design/themes.css:341` , `src/design/themes.css:369` , `src/components/changes/Changes.module.css:33` 

- **Seen:** Measured 3.98 to 4.19 to 1 on highlighted rows in nine themes and 4.36 to 4.38 for "not started" in Sand, Mist and Lavender. The minimum is 4.5 to 1. 

- **Fix:** Use the stronger grey where faint text stands on a raised row. 

1. In .thinkTime and .ln, use var(--text-muted) in place of var(--text-faint). 

2. In Sand, Mist and Lavender, darken --text-faint until it reaches 4.5 on --surface-rail. 

3. Let the accessibility test run in all 12 themes with a finished agent run on the screen. 

- **Proof that it worked:** The contrast check on a chat with an agent run and the Review panel open finds nothing in all 12 themes. 

#### **UI-15: Closing the terminal by keyboard loses the place on the page** 

**Low** · confirmed · effort small · new 

After `Ctrl+`` closes the terminal, no control has the focus. Keyboard users who were writing a message must tab through the whole window again, and typed letters go nowhere. 

- **Where:** `src/components/layout/BottomTerminal.tsx:77` , `src/hooks/useFocusReturn.ts:7` 

- **Seen:** Focus in the message field, `Ctrl+`` twice: the focus was on the page body, not in the message field. Same when the terminal was opened from elsewhere. 

- **Fix:** Give the focus back to where it was. 

1. Call the existing useFocusReturn(open) in BottomTerminal. 

2. If the earlier element is gone, focus the message field. 

- **Proof that it worked:** Focus the message field, press `Ctrl+`` twice and type: the letters appear in the message field. 

#### **UI-16: The same panel is called both "Review" and "Changes"** 

**Low** · confirmed · effort small · new 

After an edit, the chat offers "Open in Changes", but no tab has that name: the tab is called "Review". A newcomer looks for a Changes tab that does not exist. Inside Review, a button named "Changes" only scrolls up. 

- **Where:** `src/components/chat/InlineDiff.tsx:41` , `src/components/layout/RightDrawer.tsx:37` , `src/ components/changes/SessionChanges.tsx:133` 

- **Seen:** Seen after an agent run at 1440 and 1024 px: the button says "Open in Changes", the tabs are Review, Files, Run and Session. 

- **Fix:** Use one word for it. 

1. Rename the button in InlineDiff.tsx to "Open in Review". 

2. Remove or rename the button "Changes" in the Review footer. 

3. Adjust the tests that look for the old name. 

- **Proof that it worked:** A search for "Open in Changes" in src finds nothing, and the button opens the tab with the same name. 

Audit of Slate 

69 / 110 

#### **UI-17: "Hunk reverted" covers the buttons of the Review panel** 

**Low** · confirmed · effort small · new 

For four seconds after each revert, the message at the bottom right lies on top of Reject and Approve. Someone who reverts several places must wait or close it each time. 

**Where:** `src/overlays/Toaster.module.css:3` , `src/store/slices/toasts.ts:41` 

- **Seen:** With 16 px text and spacious layout, after reverting a hunk: at 1440 px the message hid most of the footer, at 1024 px it covered Approve completely. 

- **Fix:** Place messages where no buttons are. 

1. While the inspector is open, raise .region by the height of the Review footer, or place it above the message field. 

2. Check it at 1024 and 1440 px. 

**Proof that it worked:** Revert a hunk at 1024 x 700: Reject and Approve stay visible and can be clicked at once. 

#### **UI-22: Error messages disappear after four seconds** 

**Low** · confirmed · effort small · new 

When something fails, such as saving a safety copy before a revert, the message vanishes after four seconds and is stored nowhere. Whoever looks away believes that it worked. Errors use the same time as messages of success. 

**Where:** `src/store/slices/toasts.ts:41` 

- **Seen:** An error message with the text of the failed safety copy was gone after 4.2 seconds at both window sizes, without any action. 

- **Fix:** Keep errors until they are dismissed. 

1. In pushToast, use no time limit when tone is danger and ms is not given. 

2. In ToastItem, start no timer without a time limit. 

3. Leave 4 and 8 seconds for the other messages. 

**Proof that it worked:** Trigger a failed revert and wait 30 seconds: the message is still there and closes with its cross. 

#### **UI-23: The save bar covers the model field of a cloud provider** 

**Low** · confirmed · effort small · new 

In a 1024x700 window the bar with Remove and Save lies over the field where someone types model names, also while it has the focus. They type behind the bar until they scroll. The bar sticks to the bottom without room reserved for it. 

**Where:** `src/components/settings/SettingsView.module.css:157` , page Settings, Cloud at 1024x700 

- **Seen:** The focused field ran from 549 to 637 px, the bar from 571 to 616 px: half of the field was covered. 

- **Fix:** Do not let the bar float over fields. 

1. Remove position: sticky, inset-block-end and z-index from .cloudActions, so that the bar follows the last field. 

2. If it must stay in view, set scroll-padding-bottom on the scrolling area to the height of the bar. 

**Proof that it worked:** At 1024x700 add a provider and click the Models field: the field is fully visible. 

Audit of Slate 

70 / 110 

#### **UI-24: Line numbers and file names are drawn slightly off** 

**Low** · confirmed · effort small · new 

In differences, the number of an added line stands about 7 px above its code, and those rows are taller. In the file list the lower ends of letters such as g and p are cut off. It makes code harder to follow. 

- **Where:** `src/components/changes/Changes.module.css:32` , `src/components/files/FileTree.module.css:20` , `src/components/files/FileTree.module.css:40` 

- **Seen:** Seen in pictures at both sizes: rows of added lines are 28 px high, others 21. File names: 12 px of room for 13 px of text, with the rest hidden. 

- **Fix:** Align the numbers and give the names room. 

1. On .gutter add vertical-align: top, and give an empty .ln a non-breaking space so that both columns share a baseline. 

2. On .name in the file list set line-height to 1.4. 

**Proof that it worked:** In a difference every row has the same height and its number stands on the line of the code. In the file list package.json shows the whole letter g. 

#### **UI-27: Keyboard shortcuts are dead while a side panel covers the chat** 

**Low** · confirmed · effort small · new 

In a window up to 1060 px wide, Threads, History and Files open on top of the chat. While one is open, Ctrl+K, Ctrl+, and the other shortcuts do nothing, without a message. Esc has to come first. In a wider window the same keys work. 

- **Where:** `src/hooks/useGlobalShortcuts.ts:34` , `src/components/layout/LeftDrawer.tsx:45` 

- **Seen:** Ctrl+K with each of the three panels open: at 1440 px the palette opened 3 of 3 times, at 1024 px 0 of 3. **Fix:** Do not count a side panel as a dialog. 

1. Where the shortcut handler looks at the open layers, ignore those of kind "panel". 

2. For commands that open a dialog or another view, close the panel first. 

- **Proof that it worked:** At 1024x700 open Files and press Ctrl+K: the command palette opens and has focus 

#### **UI-28: Thumbs up and down look like feedback but do nothing** 

**Low** · confirmed · effort small · new 

Every reply has "Good reply" and "Poor reply". The choice is kept only in the open view and is neither saved nor used. People spend effort on it, or believe that it improves the model or is sent to someone. 

- **Where:** `src/components/chat/MessageItem.tsx:142` 

- **Seen:** Followed the click in the code: it only sets a value inside the component. A comment there says it remembers the choice for this view and sends nothing. 

- **Fix:** Remove the two buttons until they have an effect. If you keep them, save the choice with the message and say in the tooltip what it is for. 

- **Proof that it worked:** The row under a reply shows only actions with an effect, or a rating that is still there after a restart 

#### **UI-29: The same things have different names in README and app** 

**Low** · confirmed · effort small · new 

The README promises Allow, Deny and Always on everything that touches the project. The cards for edits and commands offer Approve, Deny and Session; Always exists only for some system actions. "Open in Changes" opens a tab called Review. People look for words that are not there. 

Audit of Slate 

71 / 110 

- **Where:** `README.md:43` , `src/components/chat/ToolApprovalCard.tsx:41` , `src/components/chat/ ToolApprovalCard.tsx:76` 

- **Seen:** Buttons on the edit card and on the command card: Session, Deny, Approve. After a click on "Open in Changes" the active tab was "Review"; no tab is called Changes. 

- **Fix:** Choose one word for each thing. 

1. Call the button "Allow for this session" instead of "Session". 

2. Change the README to the words on the buttons, and say where Always applies. 

3. Rename "Open in Changes" to "Open in Review". 

- **Proof that it worked:** Every button name in the README and in the shortcuts page can be found word for word in the app 

#### **UI-30: Amber status text is too pale in light themes** 

**Low** · confirmed · effort small · new 

In the four light themes the words "needs approval" and the running status in the thread list are pale orange on grey. People with weaker sight, or on a bright screen, can miss that Slate is waiting for them. 

- **Where:** `src/components/threads/ThreadsPane.module.css:66` , `src/components/threads/ ThreadsPane.module.css:67` 

- **Seen:** Measured on the selected thread, 12 pixel text: Light 2.51, Lavender 2.86, Mist 3.20, Sand 3.27. The usual minimum is 4.5. All eight dark themes pass with 6.98 or more. 

- **Fix:** Use a darker amber for text in light themes. 

1. Add a --status-warn-text token for the light themes, about #92400E. 

2. Use it for the status words, and do the same for green text in the Models screen. 

**Proof that it worked:** In all twelve themes the status text measures 4.5 or more on a selected thread. 

#### **UI-31: Screen readers hear shortcut names without the keys** 

**Low** · confirmed · effort small · new 

The keyboard shortcuts window lists each action and its keys. The keys are hidden from screen readers, so a blind user, who needs shortcuts most, hears "Settings" but never "Ctrl comma". 

- **Where:** `src/primitives/Kbd.tsx:7` , `src/overlays/ShortcutsSheet.tsx:63` 

- **Seen:** The text offered to assistive tools was "Command palette Settings Keyboard shortcuts Close the top layer", without a single key. 

- **Fix:** Give the keys a readable text in this window. 

1. Add an option to Kbd that leaves out aria-hidden. 

2. Use it in ShortcutsSheet, with a label such as "Control plus K". 

**Proof that it worked:** The accessible text of the window contains the keys of every shortcut. 

#### **UI-32: Settings offers "Mod+Enter", a key nobody has** 

**Low** · confirmed · effort small · new 

Under Interface, Send key, the second choice is called "Mod+Enter". That is a programming term. Users look for a Mod key on their keyboard, while everywhere else Slate says Ctrl. 

**Where:** `src/components/settings/SettingsView.tsx:668` 

- **Seen:** The label is fixed text, while the shortcut list and tooltips turn Mod into Ctrl or the Mac sign. 

Audit of Slate 

72 / 110 

- **Fix:** Show the real key: use formatCombo("Mod+Enter") for the label. 

**Proof that it worked:** On Windows the choice reads "Ctrl Enter". 

#### **UI-33: File names in the tree are cut off at the bottom** 

**Low** · confirmed · effort small · new 

In the Files list the lower part of letters such as g and p is cut off, so "big.log" and "package.json" look damaged. The line is exactly as high as the letters are large. 

- **Where:** `src/components/files/FileTree.module.css:20` , `src/components/files/FileTree.module.css:41` 

- **Seen:** Every name is 12 pixels high with 13 pixels of content and the overflow hidden. On the screen picture the g in "big.log" ends flat. 

- **Fix:** Give the names a line height of 1.4 instead of 1. 

- **Proof that it worked:** The tails of g and p are fully visible at all four font sizes. 

#### **UI-35: The model download refuses a name without saying why** 

**Low** · confirmed · effort small · new 

If a model name is not valid, Pull does nothing. It still looks like the active main button and no text explains what is wrong, so a beginner is stuck. 

- **Where:** `src/components/models/ModelsView.tsx:202` , `src/components/models/ModelsView.tsx:207` 

- **Seen:** Typed "not a model!!": the button was disabled but still fully white, and the screen showed no message. 

- **Fix:** Explain the expected form. 

1. When the field is not empty and valid is null, show "Use a name like qwen3.5:4b" under it and link it to the field for screen readers. 

2. Make the disabled button visibly paler. 

**Proof that it worked:** Typing "not a model!!" shows the explanation and a pale button; a valid name removes both 

#### **UI-36: Settings search lists unrelated settings first** 

**Low** · confirmed · effort small · new 

Searching the settings for "shell" shows Model folder, Context size, Thinking and others before "Auto-approve shell". The search accepts the letters scattered anywhere in the long descriptions and does not put the best match first. 

- **Where:** `src/components/settings/registry.ts:304` , `src/components/settings/registry.ts:313` 

- **Seen:** Typed "shell": six unrelated rows from General and Cloud came before the Agent section, at both sizes. 

- **Fix:** Search loosely only in names, and sort. 

1. In searchSettingRows, use fuzzyScore only for row.label; hint and keywords must contain the typed word. 

2. Put matches in the name first. 

**Proof that it worked:** "shell" lists "Auto-approve shell" first and does not list "Context size" 

#### **UI-37: Settings explain themselves in programmer notes** 

**Low** · confirmed · effort small · new 

Some settings texts describe how Slate was built, not what the choice does: "Rust ort", "voice_speak", "exact argv prefix", "Loopback by default". Users must guess, also for a setting that decides which commands run unasked. 

Audit of Slate 

73 / 110 

- **Where:** `src/components/settings/registry.ts:49` , `src/components/settings/registry.ts:146` , `src/ components/settings/registry.ts:216` , `src/components/settings/registry.ts:226` , `src/components/ settings/registry.ts:251` 

- **Seen:** The texts are shown as they are in Settings, under Models, Agent and Voice. 

- **Fix:** Describe the effect. 

1. Allowlist: "One command per line, such as npm test. Commands that start this way can skip the question." 

2. Ollama address: "This computer by default." 

3. Speech: "Speech is recognized on this computer", "Replies are read aloud while voice mode is open". 

**Proof that it worked:** Searching registry.ts for "Rust ort", "voice_speak" and "argv prefix" finds no hint text 

#### **UI-38: Diffs are harder to read than they need to be** 

**Low** · confirmed · effort small · new 

Line numbers of added lines sit above their line, so a number can be read against the wrong one. In Review, the end of long lines is cut off at the normal panel width and needs sideways scrolling. An empty first number shifts the row, and the normal view does not wrap. 

- **Where:** `src/components/changes/DiffView.tsx:64` , `src/components/changes/Changes.module.css:31` , `src/ components/changes/Changes.module.css:32` 

- **Seen:** Added rows were 27.6 px high, others 20.8 px, with the number 6.8 px above the code. In Review the lines needed 425 and 542 px in a space of 340 px. 

- **Fix:** Align the numbers and wrap long lines. 

1. In the unified view of DiffView.tsx, put a non-breaking space in an empty number instead of an empty text. 

2. In Changes.module.css, let .text wrap with pre-wrap and overflow-wrap: anywhere, and indent the following lines past the numbers. 

- **Proof that it worked:** All one-line rows measure the same height, and no diff in Review is wider than its panel 

#### **UI-39: The shortcuts list cannot be scrolled with the keyboard** 

**Low** · confirmed · effort small · new 

People who use only the keyboard cannot read the lower half of the list of keyboard shortcuts. Tab moves between the filter and Close, and the scroll keys do nothing. Typing in the filter is a way around, if you know what to look for. 

- **Where:** `src/overlays/ShortcutsSheet.tsx:54` , `src/primitives/Dialog.tsx:7` 

- **Seen:** The list is 1112 px high in a window of 480 px. Tab, Page Down, End and arrow down left it at 0; the mouse wheel moved it 300 px. 

- **Fix:** Make the list reachable: give the div with class groups tabIndex 0, role "region" and the label "Shortcuts". The Tab order of the dialog then includes it. 

- **Proof that it worked:** Open the list, press Tab until the list is selected, press End: the last group is visible 

#### **UI-40: After each approval the keyboard loses its place** 

**Low** · confirmed · effort small · new 

Someone who works without a mouse approves with Enter, and then nothing is selected. The next request needs Ctrl+Shift+A again, and after the last one Tab starts at the very top of the window. 

- **Where:** `src/components/chat/ToolApprovalCard.tsx:41` , `src/agent/agentClient.ts:218` 

- **Seen:** Approved the first of two requests and denied the second by keyboard. After both, the focus was on the page itself, at 1440 and 1024 px. 

Audit of Slate 

74 / 110 

**Fix:** Move on by itself. 

1. After a decision made on a focused card, focus the next waiting card in the same tab. 

2. If there is none, focus the message field. 

3. Leave the focus alone when the decision was made with the mouse or the user is typing. 

**Proof that it worked:** With two requests waiting: Ctrl+Shift+A, Enter, Escape handles both, and typing afterwards lands in the message field. 

#### **UI-41: Small labels that puzzle or cover something** 

**Low** · confirmed · effort small · new 

In Settings, Cloud, the bar with Forget, Remove and Save covers the list of models in a small window. The send key is called "Mod+Enter", a programmer's word for Ctrl+Enter. The file preview calls itself a set of tabs but holds a close button, which confuses screen readers. 

- **Where:** `src/components/settings/SettingsView.module.css:158` , `src/components/settings/ SettingsView.tsx:668` , `src/components/preview/PreviewPane.tsx:27` 

- **Seen:** At 1024x700 with a saved provider, the bar hid the second model in the field. On Windows the choice read "Mod+Enter". The accessibility check reported `aria-required-children` on every opened file. 

- **Fix:** Three small corrections. 

1. Remove `position: sticky` from `.cloudActions` . 

2. Show "Ctrl+Enter", or the command key on a Mac, with the function that already draws shortcuts. 

3. Remove `role="tablist"` and `role="tab"` in PreviewPane: it is a file name, not a tab. 

- **Proof that it worked:** At 1024x700 both model names are readable, Settings says Ctrl+Enter on Windows, and the accessibility check of an open file is clean. 

#### **UI-18: Text cannot be enlarged beyond 16 pixels** 

**Low** · unconfirmed · effort medium · new 

The font size setting ends at 16 px, 14% more than the default, and there is no zoom command. People with weak sight usually need up to 200%. Whether the text size of Windows helps here was not seen; trying that on Windows settles it. 

- **Where:** `src/lib/commands.ts:68` , `src/components/settings/SettingsView.tsx:57` , `src-tauri/ tauri.conf.json:15` 

- **Seen:** Settings offers 13, 14, 15 and 16 px. Ctrl+= is not bound in the interface, and the window settings do not switch on zoom keys, which are off by default. 

- **Fix:** Add a zoom. 

1. Set "zoomHotkeysEnabled": true for the main window in tauri.conf.json, and allow webview zoom in the capabilities if Tauri asks for it. 

2. List zoom in and out in the View menu and the shortcuts sheet. 

3. Check the panels at 200% in a 1440 px window: there the page is 720 px wide. 

- **Proof that it worked:** On Windows, Ctrl+= enlarges the window content to 200%, and Settings, chat and an approval can still be used. 

Audit of Slate 

75 / 110 

### **Security** 

#### **SEC-1: Opening a prepared project folder runs the attacker's program** 

**Critical** · confirmed · effort medium · new 

Someone who opens a prepared folder in Slate runs a stranger's program with their own rights, without clicking or approving anything. Slate asks git for the status at once, and its protection against commands in a project's git settings has three gaps. One variant arrives with an ordinary git clone, if a subfolder is opened. 

- **Where:** `src-tauri/src/services/git.rs:400` , `src-tauri/src/services/git.rs:158` , `src-tauri/src/ services/git.rs:479` , `src-tauri/src/services/git.rs:609` , `src-tauri/src/services/checkpoints.rs:241` , `src/components/layout/BranchPill.tsx:21` 

- **Seen:** Rebuilt Slate's exact git command outside the app, git 2.54, harmless marker file. A filter named a=b ran on status and checkpoint; a missing-object fetch command ran on status; a git store hidden in a subfolder of a normal clone ran on status. A plain filter name was blocked. 

- **Fix:** Refuse or switch off every command a project's git settings can carry, in the code that builds all git commands. 

1. In `git.rs` , let `filter_overrides` read `^(filter|hook)\.` instead of only `^filter\.` . Exit code 1 means "none set"; any other failure means: do not use this repository. 

2. In `neutralise_filters` , if a filter or hook name is empty, contains `=` or is not valid UTF-8, do not use this repository either: `detect_repo` returns None and Slate treats the folder as one without git. Keep passing the other filters with `-c` as today, because `GIT_CONFIG_COUNT` is ignored by git before 2.31. 

3. For every hook name found, add `-c hook.<name>.command=true` . Git 2.54 and later run hooks from the settings, and `core.hooksPath` does not stop them. 

4. In `build()` , set the environment variables `GIT_ALLOW_PROTOCOL=none` and `GIT_NO_LAZY_FETCH=1` . The first beats any `protocol.*` setting in the project. 

5. Add `safe.bareRepository=explicit` to `hardened_config` . 

6. In `checkpoints.rs` , let `oversized` also return every path that `git ls-files -z -s` lists with mode 160000, so `git add` leaves nested repositories out. Otherwise git starts itself inside them without Slate's protection. 

7. Add tests to `src-tauri/tests/git.rs` for: filter names `a=b` , empty and not UTF-8; a missing object with a fetch command; a git store in a subfolder of a clone; a hook in the settings; a nested tracked repository with a filter. Each asks for status, makes a checkpoint and restores it. 

Do this before CODE-2, which adds Git commands that need the same protection. 

- **Proof that it worked:** Run the three new tests in `src-tauri/tests/git.rs` : open each hostile folder, ask for status and make a checkpoint. The marker file must not appear, and an ordinary repository still shows its branch. 

- **Second check:** Slate's own git code, run on a Mac with git 2.54, started the marker program in all three ways. The first fix left two more ways open at checkpoints. The corrected fix stopped all; ordinary folders kept working. 

#### **SEC-4: One malformed reply blanks Slate, also after every restart** 

##### **High** · confirmed · effort medium · new 

A reply with 2,000 or more ">" signs in a row, from a stuck model or planted text, empties the whole window. The thread is saved and reopened at start, so Slate stays blank until someone edits its data files. The Markdown reader runs out of memory for nesting, and nothing catches the error. 

- **Where:** `src/components/chat/markdown/Markdown.tsx:42` , `src/components/chat/MessageItem.tsx:114` , `src/components/preview/FilePreviewer.tsx:86` , `src/main.tsx:52` , `src/bootstrap.ts:83` 

- **Seen:** Release build with a stand-in model: a reply of 1,000 signs was fine; 2,000, 3,000 and 6,000 emptied the window. For 3,000 and 6,000 it was still empty after two restarts. Opening a README.md with 4,000 signs also emptied it. 

Audit of Slate 

76 / 110 

- **Fix:** Do CODE-9 first: it adds the nets that catch a display error, with plain text for a broken message. Then refuse extreme nesting before it is drawn. 

1. In Markdown.tsx, skip ReactMarkdown and show plain text when a line starts with more than 100 nested ">" or list markers. The nets alone are not enough: one run crashed the browser page itself. 

2. Set a size limit as well: a list 600 levels deep froze the window for 11 seconds, a table of 3,000 columns for 6. 

3. Give the net around the whole app a second button, "Start a new session", so a bad thread can never lock people out. 

- **Proof that it worked:** Send a reply of 6,000 ">" signs plus a word: the text shows, the message box stays. Restart: the thread opens. A test in chat.test.tsx covers both. 

- **Second check:** Replies with 2,000, 3,000 and 6,000 signs emptied the window; 3,000 and 6,000 also after two restarts. 1,000 was fine. With steps 1 and 2 of the fix, 6,000 signs showed as text, also after a restart. 

#### **SEC-2: Hidden instructions in a file take effect one message later** 

**Medium** · confirmed · effort small · new 

After the agent reads a file, Slate suspends automatic edits and commands, because the file may contain hidden instructions. The next message lifts that, yet the same file text is sent again, now without its "untrusted" label. Whoever allowed edits for the session, or switched on automatic approval, can then get unasked edits or allowlisted commands. 

- **Where:** `src-tauri/src/services/agent/run.rs:204` , `src-tauri/src/services/agent/run.rs:201` , `src/ agent/agentClient.ts:91` , `src-tauri/src/services/agent/policy.rs:59` 

- **Seen:** Followed in the code: each run starts with tainted = false and copies the old history. The real history function, run on a copy, returned "TEXT FROM A DOWNLOADED FILE" as a bare tool message. The rebuilt rule then answers Auto instead of Ask. Not run with a real model. 

- **Fix:** Keep the warning for as long as untrusted text is still in the conversation. 

1. In drive() in src-tauri/src/services/agent/run.rs, pass the content of every message in req.history with the role "tool" through wrap_untrusted() with its tool_name, so the label is back. 

2. In the same place, start `tainted` as true when one of those messages comes from a tool whose category_of() is not Edit. An unknown or missing name counts as untrusted. Slate's own "wrote file" answers then do not switch off automatic approval. 

3. Do it in Rust, not in the window, so the window cannot leave it out. 

4. In src-tauri/tests/agent_loop.rs, change history_reaches_the_model_in_order_after_the_system_prefix: it expects the bare text "let a = 1;" and must expect the labelled one. 

5. Change docs/ROADMAP.md, which says that the pause lasts for one turn only. 

- **Proof that it worked:** A test in src-tauri/tests/agent_loop.rs with a tool message in the history and edits allowed: write_file asks, with tainted = true, and the request contains `<tool_output` 

- **Second check:** Ran the real Rust loop with a scripted model: after a file read in an earlier message, a write went through unasked and the old text had no label. With the fix it asked, but one existing test failed. 

#### **SEC-6: Many password files are read without asking** 

**Medium** · confirmed · effort small · new 

The assistant can read login files such as `.npmrc` , `.netrc` or `.git-credentials` in a project without asking, and their contents enter the conversation. With a remote model server they leave the computer. The rule that should always ask knows only `.env` , `.pem` , `.key` and `id_` names. 

**Where:** `src-tauri/src/services/workspace.rs:511` , `src-tauri/src/models.rs:127` 

Audit of Slate 

77 / 110 

- **Seen:** Rebuilt the name rule and tried twelve usual names: only `.env` asks. `.npmrc` , `.netrc` , `.envrc` , `.gitcredentials` , `credentials` , `.pfx` , `.p12` , `.kdbx` , `service-account.json` , `terraform.tfstate` and `secrets.yaml` do not. Reading is approved automatically by default. 

- **Fix:** Widen the list of files that always ask. 

1. In `is_sensitive_name` , add `.npmrc` , `.pypirc` , `.netrc` , `_netrc` , `.envrc` , `.git-credentials` , `credentials` , `.htpasswd` , `*.pfx` , `*.p12` , `*.jks` , `*.keystore` , `*.kdbx` , `*.tfstate` , `*.tfvars` , `serviceaccount*.json` and `secrets.*` . 

2. In `resolve` , also mark `.git/config` and anything under `.ssh` , `.aws` , `.kube` and `.docker` as sensitive. 

3. Add a test with every name. 

- **Proof that it worked:** Ask the assistant to read `.npmrc` in a test project: an approval card appears. Reading `package.json` still needs none. The new test passes. 

#### **SEC-14: Hidden characters can disguise commands and file names on approval cards** 

**Medium** · confirmed · effort small · new 

Special invisible characters reverse or hide text, so an approval card can show something else than what will run. A 

path ending in .exe was displayed as ending in .jpg. Diffs, the file tree and file previews show such characters without a warning too. 

- **Where:** `src/components/chat/ToolApprovalCard.tsx:15` , `src/components/chat/ToolApprovalCard.tsx:68` , `src/components/chat/ToolCallBlock.tsx:43` , `src/components/changes/DiffView.tsx:68` , `src/components/ files/FileTree.tsx:171` , `src/components/preview/CodeView.tsx:34` 

- **Seen:** A path whose real ending is "gpj.exe", with one reversing character before it, was drawn as "exe.jpg". Zerowidth and blank characters in a command stayed invisible, without a mark. 

- **Fix:** Make every hidden or direction-changing character visible. 

1. Add one helper in src/lib that replaces U+200B to U+200F, U+202A to U+202E, U+2060 to U+2069, U+3164, U+FEFF and control characters with a visible mark such as [U+202E]. 

2. Use it for the target, the command, the tool header, diff lines, the file tree and code previews. Copy must keep the original text. 

3. On an approval card, also show the warning "Contains hidden characters". 

- **Proof that it worked:** Show a card for a path with U+202E in it: the mark [U+202E] and the warning are visible, and the true ending can be read. 

#### **SEC-15: Links in replies hide where they really lead** 

**Medium** · confirmed · effort small · new 

A reply can show "https://github.com/login" while the link opens another site. The window shows no real address, and one click opens it in the browser. Text planted in a project file can use this for phishing, or to carry project details out in the address. 

- **Where:** `src/components/chat/markdown/Markdown.tsx:24` , `src/lib/openExternal.ts:10` 

- **Seen:** A link reading https://github.com/login but leading to evil.invalid was drawn as an ordinary link, without title or address. A click passed the other address on for opening, without a question. 

- **Fix:** Show the real address, and ask when it does not match the text. 

1. In Markdown.tsx, give every outside link a title with its full address, and show the host name after links whose text differs. 

2. When the text looks like an address on another host, or the address is longer than 200 characters or has a query, show it in full first with Open and Cancel. 

Audit of Slate 

78 / 110 

**Proof that it worked:** Click a link that reads github.com but leads to example.org: a question names example.org before anything opens. 

#### **SEC-20: An allowlisted command also approves any extra options** 

**Medium** · confirmed · effort small · new 

Whoever puts `npm test` on the allowlist and switches on automatic shell approval expects only their tests to run unasked. Slate compares just the first words. The model may add any option and choose any folder inside the project, and with npm that is enough to run a different program. `npm test` is Slate's own example. 

- **Where:** `src-tauri/src/services/shell_policy.rs:322` , `src-tauri/src/services/shell_policy.rs:343` , `src/components/settings/registry.ts:146` 

- **Seen:** On a copy, the rebuilt rule approved both `npm test --script-shell=./other.sh` and `npm test -- prefix node_modules/evil` . Really run with npm 11, the first started other.sh and the second another package's script. 

**Fix:** Approve only the exact command, unless the user says otherwise. 

1. In is_allowlisted(), require the same number of words. Let an entry that ends in `*` accept extra words. 

2. In assess(), take the working folder into account: approve automatically only in the project's main folder. 

3. Say in the settings text what `*` allows, and tell users with existing entries about the change. 

- **Proof that it worked:** Tests in shell_policy.rs: with `npm test` on the list, `npm test` is Auto; `npm test --scriptshell=x` and `npm test` with cwd node_modules/x are Ask 

#### **SEC-5: Setup program is unsigned, and users are not told how to check it** 

**Medium** · confirmed · effort medium · new 

People download SlateSetup.exe without proof that it comes from the maker. Windows cannot name a publisher, and a swapped or fake file looks the same. The project's own notes record v0.5.0 as unsigned; the README does not say so and gives no checksum. 

- **Where:** `README.md:65` , `docs/SETUP.md:47` , `docs/RELEASE-PLAN.md:37` , `.github/workflows/release.yml:9` , `.github/workflows/release.yml:111` 

- **Seen:** Searched all documents: the checksum (SHA-256) stands only in docs/RELEASE-PLAN.md and docs/PERF.md. SETUP.md says signing is handled by the release workflow, but that step is skipped without a certificate. 

- **Fix:** Publish a checksum and a proof of origin with every release now, and sign the program when a certificate is there. 

1. In release.yml, after the installer is built, write its SHA-256 to SlateSetup.exe.sha256 and upload both files. 

2. Add GitHub's build attestation step (actions/attest-build-provenance) with the rights it needs: id-token write and attestations write. 

3. Remove `--clobber` from the last line, so a published file is never replaced silently. 

4. In README.md, under the download step, say that the program is unsigned and show `Get-FileHash SlateSetup.exe` . 

5. Correct the signing sentence in docs/SETUP.md. 

6. Get a code signing certificate and set the two secrets that the workflow already expects. 

- **Proof that it worked:** The next release shows SlateSetup.exe.sha256; Get-FileHash on the download gives the same value, and `gh attestation verify SlateSetup.exe --repo ibra-Tuna/Slate` succeeds 

Audit of Slate 

79 / 110 

#### **SEC-10: Setup starts downloaded programs without checking who made them** 

**Medium** · confirmed · effort medium · new 

Someone installing Slate can end up running a foreign program. Setup downloads the WebView2 and Ollama installers and only checks that the file begins with the letters MZ, then starts it silently. Another program under the same account can swap the file in its fixed temp folder, or replace the download address through an environment variable. 

- **Where:** `installer/src/envsetup.rs:20` , `installer/src/envsetup.rs:70` , `installer/src/envsetup.rs:120` , `installer/src/paths.rs:89` , `installer/src/cli.rs:51` 

- **Seen:** A two-byte check rebuilt in Node accepted a plain text file starting with MZ. The installer code contains no signature check. Mitigations: downloads are https only, WebView2 is fetched only when missing, Ollama only with --install-ollama. 

**Fix:** Check the digital signature and the maker's name before starting the file. 

1. In verify_downloaded_exe call WinVerifyTrust and compare the signer with Microsoft Corporation or Ollama's signer. 

2. Download into a new folder with a random name and keep the file locked against writing until it starts. 

3. Ignore SLATE_WEBVIEW2_URL and SLATE_OLLAMA_INSTALLER_URL in release builds, or show the address used. 

**Proof that it worked:** A test hands over an unsigned file starting with MZ: setup refuses it and starts nothing. Microsoft's real installer is accepted. 

#### **SEC-11: The release job gives outside build tools too many rights** 

**Medium** · confirmed · effort medium · new 

Everyone who downloads Slate depends on this: if one of the outside build tools is taken over, it can put a changed SlateSetup.exe on the release page or copy the signing certificate once that is set. Every step sees the signing secrets, the whole job may write to the project, and the tools are fetched by a changeable name. 

- **Where:** `.github/workflows/release.yml:15` , `.github/workflows/release.yml:21` , `.github/workflows/ release.yml:27` , `.github/workflows/release.yml:28` , `.github/workflows/release.yml:29` , `.github/ workflows/release.yml:111` , `.github/workflows/ci.yml:25` 

- **Seen:** contents: write covers the whole job and both signing secrets sit in the job-wide env. All actions use tags or branches such as @v4 and @stable. ci.yml has no permissions block. No injected pull request text and no pull_request_target were found. 

- **Fix:** Split building from publishing and fix every tool to one exact version. 

1. Replace each action name by its full commit number in both workflows. 

2. Build with contents: read and persist-credentials: false; publish in a second job with contents: write. 

3. Give the signing secrets only to the signing steps, and add permissions: contents: read to ci.yml. 

- **Proof that it worked:** Search both workflows for uses: lines without a 40-character commit number: none. A test tag still publishes the setup. 

#### **SEC-17: A thread deleted during a reply comes back** 

**Medium** · confirmed · effort medium · new 

A conversation you deleted can reappear with its full text after a restart. If a reply is still running when you delete the thread, Slate stops the reply and saves the thread at the same moment. The save finishes after the delete and writes the file again, while Slate says "Deleted". 

Audit of Slate 

80 / 110 

- **Where:** `src/components/threads/threadActions.ts:23` , `src/components/threads/threadActions.ts:28` , `src/store/persistence.ts:120` , `src/store/slices/chat.ts:228` , `src-tauri/src/services/ persistence.rs:543` 

- **Seen:** Ran the real window code with a stand-in disk: order was delete, save start, save done; the thread left the list but its file and text were back. With no reply running, only the delete happened. The Rust save has no check for deleted threads. 

**Fix:** Make the delete wait for saves and block later ones. 

1. In src/store/persistence.ts, add a function that marks a thread as deleted, drops waiting saves and waits for the running one. 

2. Call it in deleteConversation in src/store/slices/chat.ts before the core deletes the file. 

3. In persistence.rs, remember deleted ids for this session and ignore saves for them. 

4. Add a test that deletes during a reply. 

- **Proof that it worked:** Start a long reply, delete the thread while it runs, restart Slate. The thread is not in the list and its file is gone from the conversations folder. 

#### **SEC-18: A saved cloud key goes to any new address** 

**Medium** · confirmed · effort medium · new 

Your paid API key can end up with the wrong company. The key belongs to the provider entry, not to its web address. If you change the address, by mistake or because a guide told you to, the key still counts as saved. The next "Fetch models" or chat message sends it to the new address without a warning. 

- **Where:** `src/components/settings/SettingsView.tsx:461` , `src-tauri/src/services/` 

- `provider_catalog.rs:737` , `src-tauri/src/services/ollama_bridge.rs:457` , `src/chat/cloudTarget.ts:14` 

- **Seen:** In the web build the chip still said "Saved" after the address changed to another host, and "Fetch models" sent the core the same provider id with the new address. The Rust code reads the key by id only and adds it to that request. 

- **Fix:** Tie each saved key to the host it was entered for. 

1. In the Rust key store, save the host together with the key. 

2. In provider_catalog.rs and ollama_bridge.rs, refuse to use the key when the host differs, before any request. 

3. In SettingsView.tsx, show "Enter the key again for this address" after the host changes. 

4. Add a Rust test with two hosts. 

- **Proof that it worked:** Save a test key, change the address to another host and press "Fetch models". Slate asks for the key again and the other host receives no request. 

#### **SEC-12: A planted file beside the setup could be loaded with it** 

**Medium** · unconfirmed · effort small · new 

Someone who runs SlateSetup.exe from Downloads could start foreign code: Windows may load a helper file with a system name, such as winhttp.dll, from the same folder first. An attacker must first get such a file into Downloads. To settle it: put a harmless test winhttp.dll beside the setup on Windows and see whether it loads. 

- **Where:** `installer/build.rs:14` , `installer/Cargo.toml:1` , `installer/src/main.rs:1` 

- **Seen:** The setup uses WinHTTP and other system libraries, but no link option or call limiting the search to the Windows system folder exists in the installer or its build script. 

- **Fix:** Allow system libraries to load only from the Windows system folder. 

1. In installer/build.rs add the link option /DEPENDENTLOADFLAG:0x800 for Windows MSVC builds. 

2. Call SetDefaultDllDirectories with the System32 option as the first line of main. 

3. Check slate.exe separately, because it needs DirectML.dll from its own folder. 

Audit of Slate 

81 / 110 

**Proof that it worked:** With a harmless test winhttp.dll beside the setup on Windows, Process Monitor shows the one from System32 being loaded. 

#### **SEC-3: On Windows a curly quote can smuggle in a second command** 

**Medium** · unconfirmed · effort medium · new 

On Windows, Slate puts each part of a command in straight quotes for PowerShell, but PowerShell also accepts curly quotes as the end of a text. With automatic shell approval on and `git status` on the allowlist, one crafted argument can run any other command, without a question. Settled by running the proof on Windows. 

- **Where:** `src-tauri/src/services/shell_policy.rs:51` , `src-tauri/src/services/shell_policy.rs:121` , `src-tauri/src/services/shell_policy.rs:322` 

- **Seen:** Rebuilt the quoting and the allowlist in Node. The argument ’; Write-Output INJECTED `#` after git status was approved automatically. By PowerShell's quoting rules the resulting line holds two statements. There was no PowerShell to run it. 

**Fix:** Make PowerShell read every argument as plain text. 

1. In ps_quote() in src-tauri/src/services/shell_policy.rs, double all five characters that PowerShell accepts as a single quote: ' and U+2018, U+2019, U+201A, U+201B. This is small and closes the hole. 

2. Add a test for ps_quote() with each of the five, and one on Windows that really runs the command. 

3. Later, if wanted, start programs without PowerShell. That is a bigger change: Windows then no longer finds npm and npx by their bare name (they are .cmd files), and PowerShell's own commands such as dir stop working as a list of arguments. 

- **Proof that it worked:** On Windows, a test runs argv ["git","status","’; Write-Output INJECTED #"]: the output has no separate line INJECTED, and git gets the text as one argument 

- **Second check:** The real Rust rule approved the crafted `git status` argument automatically, and asked once a file had been read in that turn. PowerShell's quoting rules accept curly quotes. The Windows part and the fix were not run. 

#### **SEC-7: Git folders inside subfolders are not protected against writing** 

**Low** · confirmed · effort small · new 

The assistant can write into the git folder of a project inside the opened folder, such as a submodule. A file placed there runs at the next commit in that project. Slate refuses this only for the topmost `.git` . By default the user still has to approve the edit. 

**Where:** `src-tauri/src/services/workspace.rs:567` 

- **Seen:** Rebuilt the check: `.git/hooks/pre-commit` is refused, `sub/.git/hooks/pre-commit` is allowed. The code compares only the first part of the path. When writing outside the project is switched on, the check is skipped entirely. 

- **Fix:** Refuse `.git` anywhere in the path. 

1. In `Sandbox::resolve` , check every part of the resolved `abs` path instead of the first part of `rel` . 

2. Compare without regard to upper and lower case, so `.GIT` is refused too. 

3. Add tests for `sub/.git/config` , `.GIT/config` and a folder outside the project. 

- **Proof that it worked:** Run the new tests: writes to `sub/.git/hooks/x` and `.GIT/config` are refused, writes to `.gitignore` and `.github/workflows/x.yml` succeed. 

Audit of Slate 

82 / 110 

#### **SEC-8: On a shared Linux computer another user can plant a hook** 

**Low** · confirmed · effort small · new 

On a Linux computer with several users, another user can make their own script run when Slate saves a checkpoint. Slate turns git hooks off by pointing to an empty folder, but its name in the shared temporary folder is guessable and an existing folder is accepted. 

- **Where:** `src-tauri/src/services/git.rs:71` 

- **Seen:** Put a script in the folder first, then ran Slate's git command for saving a checkpoint reference: the script ran. macOS and Windows give each user a private temporary folder, so they are not affected. 

- **Fix:** Use a folder that only Slate can create. 

1. In `empty_hooks_dir` , create the folder under Slate's own app data folder, or with `tempfile::tempdir()` , and keep it for the whole session. 

2. If it cannot be created or is not empty, stop with an error instead of going on. 

- **Proof that it worked:** On Linux, create `/tmp/slate-no-hooks-<number>` beforehand and start Slate: the git command line shows another folder, and a script in the old one does not run. 

#### **SEC-21: "Always" for a program stays valid after its file changes** 

**Low** · confirmed · effort small · new 

"Always" for a program remembers only its path. If that program lies in the project, the agent can change it and then start the new version without a question, even after reading untrusted text. This mainly matters on Linux, where a program can be a text file; on Windows a build would have to replace the .exe. 

- **Where:** `src-tauri/src/services/agent/run.rs:823` , `src-tauri/src/services/agent/run.rs:650` , `srctauri/src/services/snapshots.rs:712` 

- **Seen:** Followed in the code: the key is the path alone, a saved "Always" skips the check for untrusted text, and writing keeps the file's right to be executed. The edit itself still needs its own approval. 

- **Fix:** Do not offer "Always" for programs the agent can change. 

1. In can_always_allow(), return false for open_app when the path is inside the workspace or the home folder. 

2. Use the same rule for the button in ToolApprovalCard.tsx. 

3. Ignore saved entries that break the rule when approvals.json is loaded. 

**Proof that it worked:** A test: can_always_allow("open_app") is false for a program inside the workspace and true for C:\Windows\notepad.exe 

#### **SEC-22: Some file types that run code can be opened like documents** 

**Low** · confirmed · effort small · new 

Slate refuses to open programs and scripts as if they were documents, but its list misses types that also run code on Windows, such as .msc, .chm, .msp, .appref-ms and .xll. The user still has to approve, but gets no warning and is even offered "Always". 

- **Where:** `src-tauri/src/services/agent/tools/system.rs:320` , `src/components/chat/ ToolApprovalCard.tsx:40` 

- **Seen:** Compared the list with 24 risky types: 22 are missing, among them msc, chm, msp, wsc, appref-ms, application, diagcab, msix, iso, vhdx, xll and docm. 

- **Fix:** Turn the list around: allow known document types instead of refusing known bad ones. 

1. In system.rs, let open_path accept folders and a fixed list such as txt, md, pdf, png, jpg, csv, docx and xlsx, and refuse the rest with a clear message. 

Audit of Slate 

83 / 110 

2. Send the card a yes or no for "Always" from Rust, and delete the second copy of the list in ToolApprovalCard.tsx. 

**Proof that it worked:** A test: open_path refuses x.msc, x.chm and x.appref-ms and accepts x.pdf and a folder 

#### **SEC-9: A faulty model server can fill the computer's memory** 

**Low** · confirmed · effort medium · new 

A broken or hostile model server can make Slate use all memory and crash, and an answer in progress is lost. Slate collects a line or an error message until it ends, without a limit. The limit for model lists is checked only after everything has arrived. 

- **Where:** `src-tauri/src/services/ollama_bridge.rs:38` , `src-tauri/src/services/provider.rs:364` , `srctauri/src/services/provider_catalog.rs:671` , `src-tauri/src/services/ollama_meta.rs:474` 

- **Seen:** Followed in the code from the network to the buffer: no size check in either line collector, nor before the whole reply is read in the two list functions. Not run, because the Rust part could not be built here. 

- **Fix:** Stop reading when a limit is passed. 

1. Give `LineSplitter` and `SseDecoder` a limit of, say, 8 MB for one line, and return an error beyond it. 

2. Write one helper that reads a reply piece by piece and stops at a limit. 

3. Use it in place of `resp.text()` and `resp.bytes()` in `ollama_meta.rs` , `model_pull.rs` and `provider_catalog.rs` . 

**Proof that it worked:** Add a test server that sends 50 MB without a line break: the request ends with a clear error, and memory stays within a few MB of the limit. 

#### **SEC-19: Nobody is warned when a used package gets a known hole** 

**Low** · confirmed · effort medium · new 

Nine Rust packages have published holes or are no longer maintained, and no automatic check says so. The worst, zip 7.3.0, is not reachable today: Slate only writes zip files, and the holes are in reading them. The next one may be reachable. 

- **Where:** `src-tauri/Cargo.toml:47` , `src-tauri/src/commands/diagnostics.rs:134` , `.github/workflows/ ci.yml:65` 

- **Seen:** zip: CVE-2026-115905, -115906, -115907, -115908, -115909. time 0.3.45: CVE-2026-25727. Also serde_with, quick-xml, chrono, paste, zbus_names, zvariant, zvariant_derive. None is listed as used in real attacks. npm: none. 

- **Fix:** Let CI check the packages, and update the ones that have a fix. 

1. Add a job to ci.yml that runs `cargo audit` in src-tauri and in installer, and `npm audit --audit-level=high` . Run it weekly too. 

2. Set zip to 9.0.5 or newer in src-tauri/Cargo.toml and adapt write_bundle in diagnostics.rs and the zip test in tests/persistence.rs. 

3. Run `cargo update -p time` and `cargo update -p serde_with` . 

4. quick-xml comes in through plist and Tauri: update those when they allow 0.41. 

5. List the unmaintained ones without a fix in an audit.toml, each with a reason. 

- **Proof that it worked:** `cargo audit` in src-tauri reports no holes with a fix, and `cargo test --test persistence` passes 

Audit of Slate 

84 / 110 

#### **SEC-16: A middle click opens reply links past Slate's own check** 

**Low** · unconfirmed · effort small · new 

Slate checks the address only on a normal click. With the middle mouse button, the browser part itself opens the link, perhaps in a bare window inside the app. Trying it in the installed app on Windows and Linux settles whether that window appears. 

**Where:** `src/components/chat/markdown/Markdown.tsx:28` 

- **Seen:** In Chromium, a middle click on a link in a reply opened a new page for the outside address, without passing through Slate's own link code. The core has no handler for new windows. 

- **Fix:** Handle the middle click like the normal one, and refuse new windows in the core. 

1. In Markdown.tsx, add onAuxClick with the same preventDefault and the same check as onClick. 

2. In the core, build the main window with an on_new_window handler that denies every request. 

- **Proof that it worked:** Middle-click a link in a reply: it opens in the default browser or not at all, never in a new Slate window. 

#### **SEC-13: A custom install folder may be open to other Windows users** 

**Low** · unconfirmed · effort medium · new 

On a shared PC, another Windows user could replace Slate's program file if it was installed in a folder everyone can write to, for example on a second drive. Setup accepts such a folder without a warning. To settle it: install to D:\Slate on Windows and look at the folder rights with icacls. 

- **Where:** `installer/src/paths.rs:103` 

- **Seen:** validate_install_dir checks the form of the path but not who may write there. The default folder lies in the user's own profile and is not affected. 

- **Fix:** Warn or tighten the rights when others can write to the chosen folder. 

1. After creating the folder, read its access rights. 

2. If other users may write, show a warning or limit writing to the current user. 

3. Leave the default folder as it is. 

- **Proof that it worked:** Install to a folder writable by everyone: setup warns, or icacls shows that only the current user may write. 

### **Data and legal** 

#### **DATA-2: Slate says nothing leaves the computer while a cloud model is chosen** 

**Medium** · confirmed · effort small · new 

Settings > About always shows this sentence, also with a cloud model or an Ollama on another machine. Nowhere does the app say that a cloud model receives the whole earlier thread, including answers a local model wrote from the user's files. The cloud model is even told it runs on the user's computer. 

- **Where:** `src/components/settings/registry.ts:274` , `src/components/settings/SettingsView.tsx:61` , `src/ chat/chatController.ts:171` , `src-tauri/src/services/agent/prompt.rs:13` , page Settings > About at 1440 px 

- **Seen:** Set a cloud model as default and Ollama to another machine in the running app. About still read: "Nothing leaves this computer." The code sends every earlier message of the thread to the provider. 

- **Fix:** Say what is true for the current settings. 

1. Build the About sentence from the settings: local only, Ollama on another machine, or cloud provider by name. 

Audit of Slate 

85 / 110 

2. Change the hint in Settings > Models the same way. 

3. When a thread that began with a local model gets a cloud model, say once that the earlier messages will be sent, and offer a new thread. 

4. Use a system prompt without "running entirely on the user's own computer" for cloud turns. 

5. In Settings > About, show "Nothing leaves this computer" only without a cloud provider and with a local Ollama address. 

**Proof that it worked:** Choose a cloud model: About names the provider. Switch a local thread to it: a notice appears before the first message is sent. 

#### **DATA-1: Deleting a chat leaves its attachments and file copies on disk** 

**Medium** · confirmed · effort medium · new 

The dialog promises that the conversation and its messages are removed from the computer. Only the chat file goes. Attached pictures and documents, and the earlier versions of files the agent changed, stay in Slate's data folder with no button to remove them. Someone who deletes a sensitive chat believes it is gone. 

- **Where:** `src/components/threads/threadActions.ts:12` , `src/store/slices/chat.ts:228` , `src-tauri/src/ services/persistence.rs:555` , `src-tauri/src/services/snapshots.rs:249` 

- **Seen:** Followed the delete button to the end: one file, `conversations/<id>.json` , is removed. Attachments are only removed when taken out of the message box before sending. The snapshot code has no removal of old copies. 

- **Fix:** Remove everything that belongs to a chat together with it. 

1. In delete_conversation, load the chat first and collect the attachment ids in its messages. 

2. Delete the chat file, then each attachment that no other chat uses. 

3. Remove the chat's records from the snapshot list, and the stored file copies no remaining record points to. 

4. Say in the dialog that undoing the agent's changes from this chat will no longer be possible. 

- **Proof that it worked:** Send a picture, let the agent edit a file, delete the chat: the attachments and snapshots folders hold nothing from it. An automatic test checks the same. 

#### **DATA-3: The setup program ships other people's work without their licence texts** 

**Medium** · confirmed · effort medium · new 

Slate contains the Inter font, 167 npm packages, hundreds of Rust packages, ONNX Runtime and Microsoft's DirectML.dll. Most of these licences ask that their text travels with every copy. The setup installs none, not even Slate's own. A rights holder could object to the download. This is not legal advice. 

- **Where:** `installer/src/payload.rs:7` , `installer/src/install.rs:188` , `src/design/fonts.css:2` , `srctauri/assets/voice/NOTICE.md:1` , `src/components/settings/SettingsView.tsx:935` 

- **Seen:** The setup holds slate.exe, DirectML.dll and the uninstaller. The web part, built on a copy, had 124 files and no licence text. Of 66 Rust packages read, 2 use the MPL, which also asks to say where the source is. 

- **Fix:** Generate one notices file and ship it. 

1. Create THIRD-PARTY-NOTICES.txt at build time: cargo-about for the Rust packages, a licence plugin for the npm ones. 

2. Add by hand the Inter font (OFL), ONNX Runtime, DirectML with Microsoft's own terms, and the voice recording. 

3. Install it and LICENSE beside slate.exe, and remove them on uninstall. 

4. Add a Licences button in Settings > About. 

5. Let someone with legal knowledge read Microsoft's terms for passing on DirectML.dll. 

Audit of Slate 

86 / 110 

**Proof that it worked:** After installing, the program folder holds LICENSE and THIRD-PARTY-NOTICES.txt, and the latter names Inter, DirectML and ONNX Runtime. 

#### **DATA-4: Removing Slate with all data leaves the cloud keys behind** 

**Medium** · confirmed · effort medium · new 

The uninstaller offers to remove settings and chat history too. It deletes two folders, but not the API keys in Windows Credential Manager, and says nothing about them. The list of providers is gone after that, so Slate cannot remove them either. On a computer that is passed on, paid keys stay behind. 

- **Where:** `installer/src/install.rs:543` , `installer/src/ui/layout.rs:220` , `src-tauri/src/services/ secrets.rs:19` 

- **Seen:** Followed the uninstall code: it removes the program files, shortcuts, registry entries and the two data folders. The installer contains no call to the keychain. 

- **Fix:** Delete Slate's keys during a full removal. 

1. When the data is to be removed, list the Windows credentials that belong to Slate and delete them. Check on Windows how the keychain package names them, and match only those. 

2. Name the keys in the text of the checkbox. 

3. If one cannot be deleted, say so on the last page. 

- **Proof that it worked:** On Windows: save a key, uninstall with the box ticked, and Credential Manager has no Slate entry. 

#### **DATA-5: The credit for the speech model is promised but shown nowhere** 

##### **Low** · confirmed · effort small · new 

The guide says the makers of the Parakeet speech model are named in the catalog and in About. The program collects these names but no screen shows them; About says only MIT. The model's licence asks for a visible credit from those who pass it on. Slate does not ship it, so this is mostly a false statement. 

- **Where:** `docs/LOCAL_MODELS.md:124` , `src-tauri/src/services/model_catalog.rs:175` , `src/components/ settings/SettingsView.tsx:923` 

- **Seen:** Opened About in the running app: version, Ollama and MIT, no names. The field attribution is used by no screen in the code. 

- **Fix:** Show what the program already knows. 

1. In Settings > Voice, print licence and attribution under the chosen model. 

2. List the same in About. 

3. Complete the names in model_catalog.rs with those in docs/ROADMAP.md, section on the licence. 

- **Proof that it worked:** With a Parakeet model in the folder, Settings > Voice shows CC-BY-4.0 and NVIDIA. 

#### **DATA-6: Two project files say UNLICENSED while Slate is MIT** 

**Low** · confirmed · effort small · new 

LICENSE, README and About say MIT. The package files of the program and the installer say UNLICENSED, which reads as: nobody may use this. Company licence scanners and careful contributors may turn away. 

- **Where:** `src-tauri/Cargo.toml:8` , `installer/Cargo.toml:8` , `LICENSE:1` 

- **Seen:** Compared all places that name a licence: three say MIT, two say UNLICENSED, and package.json says nothing. 

- **Fix:** Write MIT everywhere. 

Audit of Slate 

87 / 110 

1. In both Cargo.toml files set license = "MIT". 

2. Add "license": "MIT" to package.json. 

Keep publish = false. 

**Proof that it worked:** grep -rn UNLICENSED --include=Cargo.toml . finds nothing. 

#### **DATA-7: A design page contains Lucide icons without their licence** 

**Low** · confirmed · effort small · new 

The old design page in the public repository holds a set of icons that its own comment calls Lucide geometry. Lucide's licence asks for its text beside copies. The app itself uses new drawings and is not affected. 

- **Where:** `docs/design-reference/slate_workspace.html:15` 

- **Seen:** The page has 57 icon symbols under the comment "Lucide geometry". The repository contains no Lucide licence. 

- **Fix:** Remove the page if nobody needs it. Otherwise put Lucide's licence text beside it. 

- **Proof that it worked:** The page is gone, or docs/design-reference/ contains Lucide's licence. 

### **Promise vs reality** 

#### **PROM-4: "Get started" leads to building from source, not using the app** 

**Medium** · confirmed · effort small · new 

Beside the download link, "Get started" opens a guide that begins with Node, Rust and Visual Studio build tools. Someone who only wants to use Slate meets a developer setup and may give up. No guide covers the first run after installing. 

**Where:** `README.md:14` , `README.md:96` , `docs/SETUP.md:8` , `docs/SETUP.md:23` 

- **Seen:** SETUP.md goes: prerequisites (Node, Rust), git clone, npm run tauri dev, build the installer. It never says to download the finished SlateSetup.exe. The README calls it "setup & first run". 

- **Fix:** Give users their own start. 

1. Point "Get started" in README.md to its own section "Get Slate (Windows)". 

2. Extend that section to the first result: install, pull a named model, open a folder, send a first request, approve a change. 

3. Rename the SETUP.md link to "Build from source", and put a line at its top that sends users to the download. 

- **Proof that it worked:** Click "Get started" in the README: the first instruction is about downloading or installing, not Node or Rust. 

#### **PROM-5: The README hides that cloud models cannot use the agent** 

**Medium** · confirmed · effort small · new 

Someone who picks Slate for its agent and plans to use an OpenAI or Anthropic key gets plain chat only: no file edits, commands or images. The README lists cloud models without this limit, so they learn it after setting up a paid key. 

- **Where:** `README.md:51` , `docs/PROVIDERS.md:10` , `src-tauri/src/services/ollama_bridge.rs:433` , `src/chat/ chatController.ts:188` 

- **Seen:** The program answers "cloud models do not support tools yet; use a local model for agent runs". The chat only starts the agent when the model is not a cloud one. PROVIDERS.md says so; the README does not. 

- **Fix:** Say it where the feature is sold. 

Audit of Slate 

88 / 110 

1. In the README row "Optional cloud models", add: chat only for now; the agent and images need a local model. 

2. Add the same to the "Not built yet" note. 

**Proof that it worked:** The README row "Optional cloud models" contains "chat only". 

#### **PROM-6: Voice is promised, but nobody is told where to get its models** 

##### **Medium** · confirmed · effort small · new 

Voice mode and dictation only work with two sets of model files that Slate does not include or download. The guides list file names, but no download address and no size. A new user cannot finish the setup from the documents. 

- **Where:** `README.md:52` , `README.md:70` , `docs/SETUP.md:51` , `docs/LOCAL_MODELS.md:122` 

- **Seen:** README, SETUP, LOCAL_MODELS and SHORTCUTS hold no download link for either model. SETUP.md says "Slate does not download models". The only source named is for the built-in sample voice. 

- **Fix:** Add the source to the voice instructions. 

1. In docs/SETUP.md, give the exact download page, version, size and license of the speech-to-text and the text-to-speech model. 

2. Show the finished folder as a small tree. 

3. In the README, shorten the voice paragraph to one sentence with a link to those steps, and say that the models are a separate download. 

- **Proof that it worked:** Following only docs/SETUP.md on a computer without the models ends with both shown as ready in Settings, Voice. 

#### **PROM-2: The linked status documents contradict the released version** 

##### **Medium** · confirmed · effort medium · new 

A developer who checks Slate before installing reads that voice has no command handlers, that no product code exists, and that real Ollama was never tested. The README says the opposite. People and AI assistants can quote either version, because old documents were never closed after 0.4.1 and 0.5.0. 

- **Where:** `docs/PLAN.md:33` , `docs/ROADMAP.md:13` , `docs/LOCAL_MODELS.md:5` , `docs/LOCAL_MODELS.md:13` , `docs/ SETUP.md:84` , `README.md:99` 

- **Seen:** README links PLAN and ROADMAP as "status & roadmap". PLAN: the mic button is disabled. ROADMAP: "No product code has been written". LOCAL_MODELS: "not verified against a real Ollama daemon"; RELEASEPLAN records real Ollama chats on 24 December. 

- **Fix:** Make one document the current status and mark the others as history. 

1. Rewrite docs/PLAN.md for 0.5.0: voice is built; list only what is really open. 

2. Put "Historical planning document, not the current status" at the top of docs/ROADMAP.md. 

3. In docs/LOCAL_MODELS.md and docs/SETUP.md, correct the sentences that say the Model folder only serves MANIFEST.json: voice reads it too. 

4. Update the "Real Ollama verification matrix" with the runs recorded in docs/RELEASE-PLAN.md. 

- **Proof that it worked:** Search docs/PLAN.md, ROADMAP.md, LOCAL_MODELS.md and SETUP.md for "mic button is disabled", "No product code" and "only for that panel": no hit outside text marked as history. 

Audit of Slate 

89 / 110 

#### **PROM-1: README hides that computers without a usable graphics card are refused** 

**Medium** · unconfirmed · effort medium · new 

Slate refuses local models that run only on the processor. The README lists no graphics card requirement and even names CPU-only as something Slate reports. Such users install everything and then get a refusal. A run on a PC whose Ollama uses only the processor settles how often this strikes. 

- **Where:** `README.md:49` , `README.md:65` , `docs/SETUP.md:3` , `src-tauri/src/services/placement.rs:241` , `srctauri/src/services/ollama_bridge.rs:362` , `src/chat/chatController.ts:58` 

- **Seen:** Followed in the code: every local turn runs a check that returns "Slate does not run local models on CPU" when no card is found, or once Ollama reports the loaded model as processor-only. Only SETUP.md mentions a GPU. The screen's headline is "Not enough GPU memory". 

- **Fix:** State the requirement before the download, or allow slow processor-only use. 

1. Under "Get Slate (Windows)" in the README, add: local models need a graphics card that Ollama supports; without one, only cloud models work. 

2. In docs/SETUP.md, first paragraph, replace "dedicated or shared GPU memory" with the same sentence: shared memory alone does not mean that Ollama uses the card. 

3. In errorCopy(), give this refusal its own headline: "Slate needs a supported graphics card for local models". It shares the kind GpuBudget with real memory shortage, so give it a kind of its own first. 

4. Optional: a setting "Allow slow CPU-only models", off by default. It must be respected in evaluate(), context_tier() and context_warnings() in placement.rs and in src/chat/telemetry.ts, or the screen keeps saying "blocked". 

- **Proof that it worked:** The README names the requirement above the download step. On a PC without a supported card, the message says so, or the model answers after switching the setting on. 

- **Second check:** The README names no graphics card; the code refuses processor-only models. The setup guide names one but wrongly accepts shared graphics memory: such a PC passes the first check, then is refused if Ollama loads the model on the processor. 

#### **PROM-3: Setup and shortcut pages show broken characters and an old version** 

**Low** · confirmed · effort small · new 

Someone following the voice setup reads "Settings ? General ? Model folder" where arrows should be. The shortcuts page describes its missing commands as those of v0.4.1. Both make the current guide look abandoned. 

- **Where:** `docs/SETUP.md:55` , `docs/SETUP.md:58` , `docs/SHORTCUTS.md:65` 

- **Seen:** Two lines in SETUP.md hold question marks instead of arrows; line 84 of the same file has the arrow right. SHORTCUTS.md says "no working action in v0.4.1", while the release is 0.5.0. 

- **Fix:** Repair the characters and drop the version number. 

1. In docs/SETUP.md replace "Settings ? General ? Model folder" and "Settings ? Voice" with the arrow used elsewhere in the file. 

2. In docs/SHORTCUTS.md write "no working action yet" instead of naming v0.4.1. 

- **Proof that it worked:** `grep -n 'Settings ?' docs/SETUP.md` and `grep -n 'v0.4.1' docs/SHORTCUTS.md` return nothing. 

#### **PROM-7: The first steps do not say which model to pull** 

**Low** · confirmed · effort small · new 

Step 3 says "Pull a model" without a name, size or reason. The agent needs a model that can use tools, so a newcomer can pick one that only chats and think the agent is broken. 

Audit of Slate 

90 / 110 

- **Where:** `README.md:66` , `src/components/models/ModelsView.tsx:261` , `src/chat/chatController.ts:188` 

- **Seen:** The README names no model that can be pulled. The app itself shows qwen3.5:4b as grey sample text. The agent only starts when the chosen model can use tools. 

- **Fix:** Name one tested starting model. 

1. In README step 3, write the model name, its download size and the graphics memory it needs. 

2. Add that the agent needs a model with the "tools" badge. 

3. Test that model once from a clean install before naming it. 

**Proof that it worked:** README step 3 contains a model name that `ollama pull` accepts, and the agent edits a file with it. 

#### **PROM-8: "Approve every change" is not true after choosing Session or Always** 

**Low** · confirmed · effort small · new 

The first paragraph promises that you approve every change before it lands. With one click on Session, later edits in that session go through without asking. That is a useful choice, but the promise is absolute and the listed buttons are not those in the app. 

- **Where:** `README.md:8` , `README.md:43` , `src/components/chat/ToolApprovalCard.tsx:76` , `docs/screenshots/ 03-agent-approval.png` 

- **Seen:** The card has Session, Deny and Approve, and Always for some actions. The README says "Allow / Deny / Always". The gallery picture has no Session button. 

- **Fix:** Describe the real choice. 

1. In the first paragraph write that Slate asks before it changes a file or runs a command, unless you allow that action for the session. 

2. In the table use the button names Approve, Session, Deny and Always. 

3. Take the gallery picture again. 

**Proof that it worked:** The button names in the README match those on the approval card. 

#### **PROM-9: The README explains a withdrawn voice engine twice** 

**Low** · confirmed · effort small · new 

New visitors read two notices about whisper.cpp and Piper, which were in 0.4.1 and are gone. For someone who never had that version, this only raises doubt, and one notice stands in the middle of the install steps. 

- **Where:** `README.md:72` , `README.md:115` 

- **Seen:** Two "v0.4.1 errata" blocks with nearly the same text, in "Get Slate" and "Development". CHANGELOG.md already tells the same. 

- **Fix:** Remove both blocks from the README and keep the entry in CHANGELOG.md. 

1. Keep one useful sentence: voice stays off, with a message, until its models are in place. 

- **Proof that it worked:** `grep -c errata README.md` returns 0, and CHANGELOG.md still mentions the change. 

#### **PROM-10: Sixteen commands are allowed for the window but were never built** 

**Low** · confirmed · effort small · new 

The list of commands the window may call includes dev server, proxy, worktrees, skills, tool servers, model import and preview. None exists. It does no harm today. But whoever builds one later gets it opened to the window without anyone deciding so again. 

**Where:** `src-tauri/src/allowlist.rs:17` , `src-tauri/capabilities/main.json:25` 

Audit of Slate 

91 / 110 

- **Seen:** Compared the lists: 81 allowed, 65 built. Missing: import_local_models, preview_register, create_worktree, start and stop_dev_server, create and stop_proxy_session, list_skills, toggle_skill, six MCP commands and audio_chunk. 

**Fix:** Allow only what exists. 

1. Remove the 16 names from allowlist.rs and the matching allow- lines from capabilities/main.json. 

2. In scripts/check-bindings.mjs, fail when an allowed command is not built. 

3. Do this after `CODE-48` , because the message box still calls list_skills. 

**Proof that it worked:** `node scripts/check-bindings.mjs` reports 65 commands exported and 65 allowlisted. 

#### **PROM-11: Four documented controls are missing or do nothing** 

**Low** · confirmed · effort small · new 

The arrow-up key does not edit the last message. Models has Unload but no Load, though the README says "load / unload". The README offers Always on anything that touches the project, but file edits and commands never have it. The thumbs under a reply do nothing and forget the choice. 

- **Where:** `docs/SHORTCUTS.md:35` , `docs/SHORTCUTS.md:44` , `README.md:43` , `README.md:50` , `src/components/ chat/MessageItem.tsx:142` 

- **Seen:** Sent a message, pressed arrow-up in the empty box: still empty, no editor opened. The composer has no code for that key. The shortcut sheet calls the A key "Always allow", but it allows for the session. The comment above the thumbs says it "sends nothing anywhere". 

- **Fix:** Build the small one and correct the rest. 

1. In PromptCapsule, let arrow-up in an empty box open the editor of the last own message. 

2. README: write "unload" and "Allow / Deny / Session". 

3. In ShortcutsSheet and SHORTCUTS.md, write "Allow for this session" for the A key. 

4. Remove the two thumbs. 

- **Proof that it worked:** Arrow-up in an empty box opens the last message for editing. A reply has no thumbs. 

### **Feature gaps** 

#### **FEAT-1: Attached files and @file mentions never reach the model** 

**High** · confirmed · effort medium · new 

Someone attaches a log or PDF and asks about it. The model receives only the file's name, so it guesses or says it sees nothing. Nothing on screen warns about this. The @file menu has the same gap: Slate can add the file's text for the agent, but the list it sends is always empty. 

- **Where:** `src/chat/chatController.ts:287` , `src/agent/agentClient.ts:195` , `src-tauri/src/services/ agent/run.rs:75` , `src-tauri/src/services/attachments.rs:126` 

- **Seen:** Attached a 43-byte text file and asked what it says. The request held the question plus "[Attached file: error-log.txt (text/plain)]", none of the file's text. The screen gave no hint. For @file, the code always sends mentions: []. 

**Fix:** Send the text of attached and mentioned files, and refuse what cannot be read. 

1. In attachFiles() in composerAttachments.ts, read files that are valid UTF-8 text and keep the text on the chip. In send() in chatController.ts, add it as a fenced block, as already happens for long pasted text, with a size limit and a visible note when cut. 

2. For PDF, extract the text or show an error on the chip. 

3. Remember the paths picked in the @ menu and pass them as mentions in agentClient.ts instead of []. Do not collect every @word from the text: pasted text could then name files. 

Audit of Slate 

92 / 110 

4. Before step 3 goes live, let mention_context() in run.rs skip files marked sensitive (such as .env) unless the user agrees. Today it would send them without asking. 

5. For plain and cloud chat, add the mentioned files' text too, after showing which files leave the computer. 

- **Proof that it worked:** Attach a text file holding a unique word and send. The stream_chat or agent_run request contains that word. A PDF is either read or refused with a message. 

- **Second check:** An attached text file never appeared in the request, only its name. With @src/a.ts the path did arrive. The Rust core adds mentioned files correctly once the window names them, but also added .env without asking. 

#### **FEAT-2: A thread of a closed project continues inside another project** 

**Medium** · confirmed · effort medium · new 

Open a thread whose project tab is closed and Slate silently attaches it to the project in front. The next agent request then works in the wrong folder while the thread talks about the old one. The list does not show which project a thread belongs to. 

**Where:** `src/store/slices/chat.ts:150` , `src/components/threads/ThreadsPane.tsx:45` 

- **Seen:** On the made-up backend: started a thread in /home/dev/shop, closed it, opened /home/dev/blog and clicked the thread. It opened in the blog tab and now belongs to blog. The thread card names no project. 

- **Fix:** Remember the folder with the thread and reopen that folder. 

1. Save workspaceRoot in the conversation and its summary (optional field, so old files still load). 

2. In openConversation(), when the thread's tab is gone, open its folder again with open_workspace_tab. If the folder is missing, open the thread read-only and offer to pick a folder. 

3. Show the project name on the thread card. 

- **Proof that it worked:** Start a thread in folder A, close A, open B, click the thread: the active tab's folder is A and the thread card says A. 

#### **FEAT-3: A thread cannot be renamed** 

**Low** · confirmed · effort small · new 

Threads are named after the first words of the first message and keep that name. With many similar questions people cannot tell them apart. The function to rename exists, but no screen uses it. 

- **Where:** `src/store/slices/chat.ts:210` , `src/components/threads/ThreadsPane.tsx:45` 

- **Seen:** The right-click menu of a thread shows Open, Pin thread and Delete session. In the code, renameConversation is only called when the first message is sent. 

- **Fix:** Add Rename to the thread menu. 

1. In ThreadsPane.tsx, add the entry and an inline text field, saved with Enter and cancelled with Escape. 

2. Call renameConversation(), which already saves loaded and unloaded threads. 

**Proof that it worked:** Rename a thread, restart Slate: the new name is still there. 

Audit of Slate 

93 / 110 

**Survival** 

#### **SURV-1: When saving fails, nobody is told and work is lost** 

**High** · confirmed · effort medium · new 

With a full disk, a locked file or data from a newer version, Slate keeps chatting as if all is well. After closing, the new messages, drafts and settings are gone. The failure is only written to a developer console that users do not see, and the failed save is not tried again by itself. 

- **Where:** `src/store/persistence.ts:131` , `src/store/persistence.ts:105` , `src/bootstrap.ts:22` , `src/ store/slices/settings.ts:62` 

- **Seen:** Made the backend answer every save with "not enough space on the disk" and sent a message. 4 of 4 saves failed, the answer appeared normally, 0 messages on screen mentioned it. 

- **Fix:** Show failed saves and try them again. 

1. In persistence.ts, on a failed save put the conversation id back in pendingConversations (or set workspaceDirty) and retry after 5, 15 and then every 60 seconds. 

2. Do the same for settings: bootstrap.ts must pass the error on instead of swallowing it. 

3. Show one lasting banner while something is unsaved, with the reason, Retry and Copy thread. 

4. In read-only mode show the banner from the start and do not retry. 

CODE-7 and CODE-8 use this banner for their messages, so do this one first. 

- **Proof that it worked:** Let conversation_save fail twice, then work: a banner appears after the first failure, disappears after the third try, and the saved thread holds the last message. 

- **Second check:** With saves answering 'no space', no message appeared and a failed conversation stayed unsaved until something else changed. With retries and a message added, the third try saved it and the message went away. 

#### **SURV-5: Users never hear about a new version** 

**Medium** · confirmed · effort small · new 

Slate does not check for updates or offer a link to look. Someone who installed 0.5.0 keeps it, including known security holes, until they happen to visit the GitHub page. 

**Where:** `src/components/settings/SettingsView.tsx:930` , `src-tauri/Cargo.toml` , `README.md:16` 

- **Seen:** Searched the app, the core and the installer for an update check: none. Settings, About shows the version number only. 

- **Fix:** Add a check that fits a local-first app. 

1. In About, add Check for updates. It asks GitHub for the newest release number in the Rust core, only when pressed, and opens the release page. 

2. Offer a weekly automatic check that is off until the user agrees, and say what is sent. 

3. Do not install by itself until releases are signed. 

- **Proof that it worked:** With a stand-in that answers 9.9.9, pressing the button shows that a new version exists. With the option off, starting Slate sends no request. 

#### **SURV-2: A crash during an answer loses it and saves an empty reply** 

**Medium** · confirmed · effort medium · new 

While a model or agent is working, nothing of the answer is stored. If Slate or Windows stops, a long agent run is gone from the thread although its file changes remain. The thread then shows an empty reply marked as complete, so nobody sees that something is missing. 

Audit of Slate 

94 / 110 

- **Where:** `src/store/persistence.ts:163` , `src/chat/chatController.ts:94` , `src/chat/messages.ts:24` **Seen:** Halfway through an answer the screen had 45 characters; the stored thread had 0, with status complete. Switching to another window did not save it either. The closing hook stored 90 characters, also marked complete. 

**Fix:** Save running answers regularly and mark the stored copy as stopped. 

1. In persistence.ts, save a running conversation at most every 5 seconds, and right after each tool result. 

2. In saveConversationNow(), when the conversation is still streaming, write a copy in which only the running message has the status stopped. Leave the message on the screen as it is. 

3. The save at the end of the turn then writes the final status, as today. After a crash the thread shows Stopped and Continue. 

4. Do not add a new status to the file format: older versions of Slate cannot read it and would move the conversation aside as damaged. 

- **Proof that it worked:** Kill Slate 10 seconds into a long answer and start it again: the thread shows the text up to at most 5 seconds before, marked as stopped with Continue. 

- **Second check:** During an answer the screen had 60 characters, the stored reply 0, marked complete. Normal closing stored all 60. With regular saves, part of the answer was stored and marked as stopped. 

#### **SURV-3: Restoring a checkpoint removes new files the dialog promises to leave** 

**Medium** · confirmed · effort medium · new 

The confirmation says files never committed to Git are left alone. In fact every file made since the checkpoint disappears from the folder, and older uncommitted ones go back to their old content. A copy stays in the safety checkpoint, but someone who trusts the sentence does not know to look there. 

- **Where:** `src/components/history/HistoryPane.tsx:91` , `src-tauri/src/services/checkpoints.rs:146` 

- **Seen:** Replayed the same Git steps on a test folder: made a checkpoint, then created notes.txt without committing it, then restored. notes.txt was gone. Its text was only in the safety checkpoint. 

- **Fix:** Tell the truth, and name the files first. 

1. Add a Rust command that previews a restore: build a tree of the current files in a temporary index, as create_inner() does, without saving a checkpoint. Compare it with the target by `git diff-tree -r --namestatus` . A plain Git comparison would miss files that were never added to Git. 

2. In the dialog, show how many files will be changed and removed, with their names. Replace the sentence by: files made since then are removed, uncommitted changes go back, and both are kept in the safety copy. Ignored files such as .env stay. 

3. Offer a choice to keep new files. For that, add the paths that only exist now to the target tree before the twotree merge in restore_checkpoint(). 

4. Compute the list again at the restore itself, because files may change while the dialog is open. 

**Proof that it worked:** Make a checkpoint, create notes.txt, restore: the dialog names notes.txt as removed. With keep new files chosen, notes.txt is still there. 

- **Second check:** Replayed the Git steps: notes.txt vanished and an older uncommitted file went back, while .env stayed. Restoring the safety copy brought both back. Leaving new files out of the restore also worked. The dialog change was not built. 

#### **SURV-6: After a crash there is no message and no report button** 

##### **Medium** · confirmed · effort medium · new 

A drawing error in the interface leaves an empty window. Errors of the interface reach no log file, a start failure tells users to see a console, and crash files are never mentioned. A complete report maker exists in the core, but no button calls it. So neither user nor maker learns what broke. 

Audit of Slate 

95 / 110 

- **Where:** `src/main.tsx:53` , `src/boot/boot.ts:162` , `src-tauri/src/commands/diagnostics.rs:27` , `srctauri/src/services/logging.rs:170` 

**Seen:** Put one damaged message in a thread: the whole interface vanished, 0 elements and 0 characters left. A search of the interface found no use of diagnostics_bundle. 

**Fix:** Catch errors, log them and offer the report. 

1. Wrap App and each pane in an error boundary (a part that catches drawing errors) with Reload and Create report. 

2. Send interface errors to the core's log, through the existing filter. 

3. In About, add Create problem report, which calls diagnostics_bundle and shows the file. Nothing is sent by itself. 

4. At start, if a new crash file exists, offer the same. 

5. Change CONTRIBUTING.md, which sends people to a "Settings > Diagnostics" that does not exist, to "Settings > About". 

**Proof that it worked:** Put a damaged message in a thread: a message with Reload appears and the other panes still work. The report button creates a zip. 

#### **SURV-4: Threads exist in one place, without backup or export** 

##### **Medium** · confirmed · effort large · new 

All threads, drafts and settings sit in one folder on one computer. Slate makes no copies, cannot export or import, and does not say where the folder is. A broken disk, a new computer or a mistaken delete means everything is gone. 

- **Where:** `src-tauri/src/services/persistence.rs:5` , `src/components/threads/threadActions.ts:12` , `src/ lib/commands.ts:47` 

- **Seen:** Searched the app and its settings: no backup, import or open-data-folder function, and Export thread is switched off. The only automatic copy is the one made when an old settings file is converted. 

- **Fix:** Add a backup people can make and restore. 

1. In Settings, About, add Open data folder, Back up everything and Restore from backup. The backup is a zip of settings, tabs, drafts, conversations and attachments, never keys. 

2. On restore, first move the current data aside, then unpack with checks on names and sizes. 

3. Move deleted threads to a trash folder for 30 days, and say so in the delete dialog. 

- **Proof that it worked:** Back up, start with an empty data folder and restore: the same number of threads appears, and one opens with its picture. 

### **Speed** 

#### **SPEED-1: Slate stays locked at startup until the model server answers** 

**Medium** · confirmed · effort small · new 

Someone whose Ollama is busy, hanging or on a slow remote computer cannot read old chats, open files or change the address; only "Starting Slate…" shows. The start waits for the model list, then the details of each model, each with a 15-second limit. The interface contract says this must not hold up the start. 

- **Where:** `src/boot/preload.ts:44` , `src/boot/preload.ts:46` , `src/main.tsx:58` , `src/chat/models.ts:21` , `src-tauri/src/services/http_egress.rs:21` , `docs/UI-CONTRACT.md:105` 

- **Seen:** Production build with a stand-in backend: usable after 0.4 and 0.7 s. Model list and details delayed 3 s each: 6.3 s. Delayed 15 and 5 s: 20.5 s. A graphics-card answer delayed 5 s held it for 5.2 s, twice. 

- **Fix:** Let the start wait only for settings and the saved workspace. 

Audit of Slate 

96 / 110 

1. In prefetchPanelData() in src/boot/preload.ts, take hydration.daemon, hydration.cloud and pollTelemetry() out of the jobs that are awaited; start them without waiting. 

2. Show "Looking for Ollama…" in the model picker until modelsStatus.loading is false. 

3. Correct the prefetch row in docs/UI-CONTRACT.md section 7, which contradicts section 5. 

- **Proof that it worked:** Delay list_models by 15 seconds in the mock backend and start Slate: it is usable in under 2 seconds and the models appear later 

#### **SPEED-2: Sending a message freezes Slate when there are many threads** 

**Medium** · confirmed · effort medium · new 

With a long history, Slate freezes for a moment each time you send a message, start a thread or pin one. The Threads list draws every thread ever kept, and its sliding animation measures all of them whenever the order changes. 

- **Where:** `src/components/threads/ThreadsPane.tsx:87` , `src/components/threads/ThreadsPane.tsx:161` , `src/components/threads/ThreadsPane.tsx:35` 

- **Seen:** Time to send on this Mac: 100 threads 0.03 s, 1,000 0.29 s, 3,000 2.1 s. Slowed four times: 1,000 1.2 s, 3,000 8.8 s. Pinning with 1,000 threads: 1.2 s, or 0.12 s with animation off. 

- **Fix:** Draw only the threads that are visible, and do not animate a long list. 

1. Show the newest 50 threads and add more while scrolling, or reuse the windowing from FileTree.tsx. 

2. Turn the list animation off above about 50 threads. 

3. Use one shared 30-second clock for the "minutes ago" labels in place of one per thread. 

**Proof that it worked:** Load 3,000 threads and send a message: the longest freeze stays under 0.1 s. 

#### **SPEED-3: Big reviews and very long chats are drawn whole and freeze Slate** 

**Medium** · confirmed · effort medium · new 

After a large agent job, opening Changes or switching its layout stops the window for one to two seconds, and each further edit stops it again while the pane is open. Very long chats open slowly too. Every line, message and thread is put on the page at once, even when out of sight. 

- **Where:** `src/components/changes/SessionChanges.tsx:98` , `src/components/changes/DiffView.tsx:40` , `src/ components/changes/DiffView.tsx:64` , `src/components/chat/MessageList.tsx:83` , `src/components/ threads/ThreadsPane.tsx:161` 

- **Seen:** Medians of 3 on a fast Mac under load. 200 files with 200 lines: 1.6 s to show, 0.66 s per further edit, 183,000 page elements. One 40,000-line change: 1.8 s. Chat with 500 messages 0.7 s, with 2,000 3.0 s. 3,000 threads: 0.57 s. 

- **Fix:** Draw only what is near the visible part, as the file tree already does. 

1. In SessionChanges.tsx, show files beyond the first 20 folded, and build a DiffView only when its file is opened. 

2. In DiffView.tsx, draw the first 500 lines of a hunk and add a "Show all" button. 

3. Wrap DiffView in memo() with a stable onRevertHunk, so that one new edit does not redraw all files. 

4. In MessageList.tsx, draw the last 100 messages and add earlier ones while scrolling up. 

- **Proof that it worked:** Load 200 changes of 200 lines through setChanges: the pane shows in under 0.3 seconds with fewer than 10,000 elements 

Audit of Slate 

97 / 110 

#### **SPEED-5: Opening Files may scan every file of a project, including node_modules** 

**Medium** · unconfirmed · effort small · new 

In projects with tens of thousands of files, opening the Files pane may cause heavy disk work each time. The watcher covers the whole folder; node_modules is only filtered out of its reports afterwards. On Windows its library is believed to list every file first. Timing watch_workspace on Windows with a 50,000-file project settles it. 

- **Where:** `src-tauri/src/services/file_watcher.rs:56` , `src-tauri/src/services/file_watcher.rs:94` , `srctauri/src/commands/files.rs:54` , `src/components/files/useFileTree.ts:74` 

- **Seen:** Followed in the code: the pane calls watch_workspace when it opens; that watches the root recursively with the library's default file cache and without a background thread. The library's source was not available and nothing was timed. 

- **Fix:** Measure first, then avoid the full scan. 

1. Log how long debouncer.watch() takes on Windows in a project with a large node_modules. 

2. If it is slow, replace new_debouncer() by new_debouncer_opt() with NoCache. 

3. Run file_watcher::watch() inside spawn_blocking in watch_workspace, as read_directory does. 

- **Proof that it worked:** On Windows, watch_workspace returns in under 0.2 seconds for a project with 50,000 files in node_modules, and a renamed file still appears 

#### **SPEED-6: The terminal becomes about ten times slower after 5,000 lines** 

**Low** · confirmed · effort small · new 

Whoever prints a big log waits longer once the terminal's memory of 5,000 lines is full: from then on every new line moves the whole list. Output that arrives faster queues up without a limit, so the screen runs behind the program. 

- **Where:** `src/components/terminal/VtScreen.ts:166` , `src-tauri/src/services/pty.rs:222` 

- **Seen:** Plain text in the production build: 36 MB per second at first, 3.7 to 3.9 later; 16 MB took 4.3 s. In a separate run of the screen code, dropping old lines in blocks took 38 to 202 ms per MB, against 250 to 799 as shipped. **Fix:** Drop old lines in blocks instead of one at a time. 

1. In pushHistory() in VtScreen.ts, let scrollback grow to maxScrollback + 1000 and then cut it back to maxScrollback with one slice(). 

2. Add a test that feeds 16 MB and compares the first and last megabyte. 

**Proof that it worked:** Feed 16 MB of text to VtScreen: the last megabyte takes at most twice as long as the first 

#### **SPEED-8: Folders with more than 5,000 entries silently miss files** 

##### **Low** · confirmed · effort small · new 

In a very large folder, such as a data set or generated output, some files do not appear in the tree and the agent does not see them either. Listing stops at 5,000 entries, before sorting, and neither the user nor the model is told. 

- **Where:** `src-tauri/src/services/workspace.rs:956` , `src-tauri/src/services/agent/tools/fs.rs:74` 

- **Seen:** Followed in the code: the loop ends at 5,000 entries in the order the disk gives them, sorting comes later, and the returned list has no field that says it is incomplete. 

- **Fix:** Say when a listing is incomplete. 

1. Let list_directory() also return whether it stopped at MAX_DIR_ENTRIES. 

2. Show "Only 5,000 entries are shown" as the last row in FileTree.tsx. 

3. In list_dir() in tools/fs.rs, add the same sentence to the text for the model. 

- **Proof that it worked:** A Rust test with 5,001 files in one folder gets 5,000 entries and the mark that the list is incomplete 

Audit of Slate 

98 / 110 

#### **SPEED-4: Long code or tables make Slate stutter while the reply arrives** 

**Low** · confirmed · effort medium · new 

While a model writes one long code block or table, scrolling and typing become jerky, and it gets worse with every line. Slate reads and colours the whole block again for each screen update. 

- **Where:** `src/components/chat/markdown/Markdown.tsx:52` , `src/components/chat/markdown/ CodeBlock.tsx:20` , `src/components/chat/markdown/CodeBlock.tsx:18` 

- **Seen:** Code at 100 lines a second, time per screen update near the end: 1,500 lines 62 ms, 3,000 lines 106 ms on this Mac; 214 and 354 ms slowed four times. Ordinary text stayed at 17 ms. 

- **Fix:** Do not redo the whole block for every new piece of text. 

1. While a block is still arriving, show it as plain text and colour it when it ends, or colour only finished lines once. 

2. For blocks over about 200 lines, update at most five times a second. 

3. Treat finished table rows the same way. 

**Proof that it worked:** Stream 3,000 lines of code: updates stay under 50 ms on this computer to the end. 

#### **SPEED-7: Every start reads all saved conversations completely** 

##### **Low** · confirmed · effort medium · new 

The more someone has chatted, the longer Slate takes to open. To list titles, the core reads and decodes every conversation file, one after another, while the start screen waits. Nothing keeps the list between starts. 

- **Where:** `src-tauri/src/services/persistence.rs:605` , `src-tauri/src/services/persistence.rs:621` , `srctauri/src/services/workspace.rs:108` , `src-tauri/src/commands/workspace.rs:19` 

- **Seen:** The same steps rebuilt in Node, files already in memory: 100 conversations (13 MB) 21 to 59 ms, 1,000 (127 MB) 350 to 531 ms, 3,000 (381 MB) 1.1 to 1.3 s. The Rust version itself was not timed. The project's own limit is 800 ms. 

- **Fix:** Keep the list of summaries in a small file of its own. 

1. In index_put() and index_remove(), also write the summaries to conversations-index.json with write_atomic(), with each file's size and change time. 

2. In scan_conversations(), reuse an entry when size and time match, and read only the other files. 

3. In load_workspace, run store.snapshot() inside spawn_blocking. 

- **Proof that it worked:** With 3,000 saved conversations the second start opens only the index and changed files, and load_workspace answers in under 0.2 seconds 

### **AI features** 

#### **AI-1: In longer agent runs the AI can forget the task itself** 

**High** · unconfirmed · effort medium · new 

Slate shortens history only between messages, never inside a running task. File contents pile up until Ollama drops the oldest message, which is your request. The agent then carries on without its goal or your limits. A long run against real Ollama settles it. 

- **Where:** `src-tauri/src/services/request_builder.rs:404` , `src-tauri/src/services/agent/run.rs:545` , `src-tauri/src/services/agent/tools/mod.rs:10` 

- **Seen:** Rebuilt the cutting rule in Node, with a stand-in that drops oldest messages as Ollama does. With full 32,000-character reads, the task was gone after read 4 at 32,768 tokens and read 1 at 8,192. Slate cut nothing. 

- **Fix:** Shorten old tool results inside the run, and always keep the user's request. 

Audit of Slate 

99 / 110 

1. Limit one tool result to about a quarter of history_budget() instead of a fixed 32,000 characters. 

2. Before each model turn in drive(), measure only the current turn (from the user's message on) against history_budget(). Do not count earlier turns: history_start() already drops those, and counting them removes fresh results while old chat stays. 

3. While too large, replace the oldest tool results of this run with "[earlier output removed, read again if needed]", but never those of the latest step. 

4. If it still does not fit, stop with a clear message. 

- **Proof that it worked:** A Rust test with context 8192 and five 30,000-character reads: every request to the standin contains the user's task and stays within the budget. 

- **Second check:** Real Rust core, stand-in Ollama: after five file reads Slate sent about 43,000 tokens into an 8,192 window. Under Ollama's dropping rule the task was gone after the first read. With the corrected fix it stayed. 

#### **AI-2: The tool helper for simpler models works without memory** 

**Medium** · confirmed · effort medium · new 

For models without tool support, a small helper model picks the tools. It sees only your last sentence, not the conversation, and results without knowing which file they came from. "Now rename it there too" means nothing to it, so it may choose the wrong file or repeat itself. 

- **Where:** `src-tauri/src/services/agent/router.rs:540` , `src-tauri/src/services/agent/run.rs:340` , `srctauri/src/services/agent/run.rs:385` 

- **Seen:** Rebuilt the helper's prompt in Node after two file reads. It held no path, each result was cut at 2,000 characters, and the cut removed the mark that closes untrusted text (1 of 2 left). 

- **Fix:** Give the helper what it needs to decide. 

1. Store name, arguments and result in previous, and print the arguments in directed_prompt(). 

2. Add the `<env>` block and the last few turns, shortened, to the prompt. 

3. Shorten results before wrapping them as untrusted, not after. 

4. Keep the total within caller_ctx by dropping the oldest results. 

5. Choose the length of each result by the helper's own memory (up to 8,192) instead of fixed 2,000 and 3,000 characters. 

- **Proof that it worked:** Extend the directed test in agent_routing.rs: the second helper request contains the path of the first read, the earlier user turn and complete untrusted marks. 

#### **AI-3: Ollama's own cloud models are shown as running on this machine** 

**Medium** · unconfirmed · effort small · new 

Ollama also offers models that run on its servers, with names ending in "-cloud". Slate knows only its own "cloud:" prefix, so it would list these under "On this machine" and give them project files through the agent. Signing in to Ollama and adding such a model settles it. 

- **Where:** `src-tauri/src/services/model_roles.rs:23` , `src/components/chat/ModelPicker.tsx:60` , `src/ chat/modelRoles.ts:24` 

- **Seen:** is_cloud_model() checks only for the start "cloud:". No code in the core or the window looks for a "-cloud" name or a remote host in Ollama's model list. 

- **Fix:** Recognise these models and label them. 

1. In the Ollama model list, read the remote fields (remote_host, remote_model) and treat names ending in "- cloud" or ":cloud" as remote. 

2. Show the cloud icon and "Runs on ollama.com" in the picker. 

3. Ask once before an agent run sends project files there. 

Audit of Slate 

100 / 110 

**Proof that it worked:** A stand-in model list with "x:120b-cloud" shows it as cloud in the picker, and an agent run asks before starting. 

#### **AI-4: A second badly written tool call ends the whole run** 

**Low** · confirmed · effort small · new 

Small models often write tool calls with small mistakes. Slate repairs one per run. The next one ends the run with an error, even after 20 good steps, although the same repair would work again. The model is never told what was wrong. 

- **Where:** `src-tauri/src/services/agent/run.rs:493` , `src-tauri/src/services/agent/run.rs:557` 

- **Seen:** Followed the code: repairs_used is raised once and never reset, and the else branch ends the run. The project's own test expects this ("malformed_json_is_repaired_once_then_fails"). 

- **Fix:** Repair every call, and return failures to the model. 

1. Try repair_tool_json() for each bad call. 

2. If it fails, add a tool result "The arguments were not valid JSON, try again" instead of ending the run. 

3. End only after three failures in a row, and change the test to match. 

- **Proof that it worked:** Test: two damaged but repairable calls in one run both execute, and three hopeless ones in a row end the run. 

#### **AI-5: "Max tool steps" does not limit the number of tool calls** 

**Low** · confirmed · effort small · new 

The setting promises an "upper bound on tool calls in one agent run". The code counts rounds, and a model may ask for any number of calls in one round. A confused model can start far more reads than the limit says. Edits and commands still ask. 

- **Where:** `src-tauri/src/services/agent/run.rs:484` , `src-tauri/src/services/agent/run.rs:526` , `src/ components/settings/registry.ts:156` 

- **Seen:** Followed the code: steps goes up by one per model answer, and the loop over all calls in that answer has no limit. The loop check only notices the same call three times in a row, so A, B, A, B passes. 

- **Fix:** Count each call. 

1. Raise steps inside the loop over parsed calls and stop when max_steps is reached. 

2. Let detect_repeated_call() also notice short cycles, for example the same call five times in the last ten. 

- **Proof that it worked:** Test: a stand-in that asks for 40 different reads in one answer with the limit at 25 runs exactly 25. 

#### **AI-6: A silent cloud provider leaves the chat waiting forever** 

**Low** · confirmed · effort small · new 

If a provider accepts the request and then sends nothing, Slate waits without end and without an explanation. The only way out is to press Stop yourself. There is a limit for connecting, but none for silence. 

- **Where:** `src-tauri/src/services/http_egress.rs:44` , `src-tauri/src/services/ollama_bridge.rs:471` 

- **Seen:** Followed the code: the client sets only a 3-second connection limit, and both the request and the reading of the stream wait without a limit until the user cancels. 

- **Fix:** Add a limit for silence, not for the total time. 

1. In run_cloud_turn(), wrap send() and each stream.next() in a timeout of about 120 seconds. 

2. Report it as "The provider stopped answering", with Retry. 

Audit of Slate 

101 / 110 

**Proof that it worked:** A stand-in provider that sends headers and then nothing gives an error with Retry after the limit; one that sends a word every 30 seconds finishes. 

### **Handover** 

#### **HAND-1: Parts of the project exist only on the owner's computer** 

**Medium** · confirmed · effort small · new 

Documents point to a work plan in the owner's user folder, a design skill that is not in the project, and a design file in an outside tool. No one else is named who can publish, or who owns the signing certificate. If the owner is away, a successor lacks these pieces. 

**Where:** `docs/RELEASE-PLAN.md:27` , `AGENTS.md:21` , `DECISIONS.md:19` 

- **Seen:** .opencode holds only two reviewer files, no skills/slate-design. RELEASE-PLAN.md names 

- `C:\Users\Ibra\.opencode\plan\` ... as the plan. DECISIONS.md rests on the Penpot project "Karen Project". There is no CODEOWNERS file and no list of accounts. 

- **Fix:** Bring the missing pieces in, and name a second person. 

1. Add the slate-design skill to .opencode/skills, or remove the line from AGENTS.md. 

2. Copy the 0.5.0 plan to docs/ and correct the path. 

3. Export the Penpot file to docs/design-reference. 

4. Add a section "Accounts" to CONTRIBUTING.md: who owns the repository, the certificate and the design file, and who is second. No passwords. 

**Proof that it worked:** `grep -rn 'C:.Users.Ibra' docs` finds nothing, and every path AGENTS.md names exists. 

#### **HAND-2: People who find a security hole have no address to write to** 

**Low** · confirmed · effort small · new 

CONTRIBUTING.md asks for private reports, "if the option is available", or to contact the maintainer directly. No address is given anywhere. Someone who finds a hole in a program that runs commands on users' computers may post it publicly instead. 

**Where:** `CONTRIBUTING.md:98` 

**Seen:** Searched the documents for a contact address: none. There is no SECURITY.md. 

- **Fix:** Give one working private way. 

1. Switch on private vulnerability reporting in the repository settings. 

2. Add SECURITY.md with the link to that form, the supported versions, and how soon an answer comes. 

3. Link to it from CONTRIBUTING.md and drop "if the option is available". 

- **Proof that it worked:** SECURITY.md exists, and its link opens a private report form for someone who is not a member. 

### **What if** 

#### **DRILL-1: Slate never checks whether Ollama is too old** 

**Low** · confirmed · effort small · new 

Someone with an Ollama older than 0.9.0, the minimum in the README, gets no hint that this is the cause when models or answers fail. The check and its clear message were written, and the architecture document lists it, but the app never calls it. 

Audit of Slate 

102 / 110 

- **Where:** `src-tauri/src/services/ollama_meta.rs:90` , `docs/ARCHITECTURE.md:66` , `README.md:64` 

- **Seen:** Searched the whole project for check_version: its definition, two uses in tests and one mention in the documents. No use in the app. Only the developers' preflight scripts compare the version. 

- **Fix:** Use the check that already exists. 

1. When Ollama answers at start and after Retry, call check_version(). 

2. If it returns the error, show its text above the message box with a link to the Ollama download page. 

3. Add a test that an old version reaches the screen as this message. 

**Proof that it worked:** Let a stand-in Ollama answer version 0.8.0: Slate shows "Ollama 0.8.0 is too old; Slate needs 0.9.0 or newer". With 0.17.4 nothing appears. 

#### **DRILL-2: An empty cloud account is reported as too many requests** 

**Low** · confirmed · effort small · new 

If a provider refuses with code 429 because the credit is used up, Slate says to try again shortly, which never helps. Every refusal with code 403, such as a blocked region, is blamed on the key. Slate reads the provider's real reason and then throws it away. 

- **Where:** `src-tauri/src/services/ollama_bridge.rs:518` , `src-tauri/src/services/ provider_catalog.rs:756` 

- **Seen:** Rebuilt the function outside the app. 429 with "exceeded your current quota" became "rate limiting requests; try again shortly"; 403 with "region is not supported" became "rejected the API key". No real provider was asked. 

**Fix:** Show the provider's reason beside Slate's advice. 

1. In cloud_http_error(), for 403 and 429, add the text in detail, already limited to 300 characters, after removing credentials as http_error() does. 

2. For 429 with the code insufficient_quota, say that the account has no credit left. 

3. Keep 401 as the message about the key. 

4. Do the same in http_error() in provider_catalog.rs. 

**Proof that it worked:** Tests with 429 insufficient_quota, plain 429 and 403 expect three different messages, each with the provider's reason and none with a key 

### **Packages with known holes** 

9 packages with 17 known holes: 1 Critical, 3 High, 3 Medium, 10 Unknown. None of them is on the list of holes used in real attacks. Looked up on 25 December 2026, for 1082 packages. A known hole counts as a finding above only where the project can be hurt by it. 

|**Package**|**Worst**|**Known holes**|**Fixed**<br>**in**|**Part of the**<br>**live app**|
|---|---|---|---|---|
|zip 7.3.0|Critical|CVE-2026-115905 (Critical); CVE-2026-115907 (High); CVE-2026-<br>115909 (High); CVE-2026-115908 (High); and 4 more|9.0.5|not known|
|time 0.3.45|Medium|CVE-2026-25727 (Medium)|0.3.47|not known|
|serde_with 3.17.0|Medium|GHSA-7gcf-g7xr-8hxj (Medium)|3.21.0|not known|
|chrono 0.4.46|Unknown|RUSTSEC-2026-0543 (Unknown)|no fix<br>yet|not known|
|paste 1.0.15|Unknown|RUSTSEC-2024-0436 (Unknown)|no fix<br>yet|not known|
|quick-xml 0.38.4|Unknown|RUSTSEC-2026-0194 (Unknown); RUSTSEC-2026-0195 (Unknown)|0.41.0|not known|



Audit of Slate 

103 / 110 

|**Package**|**Worst**|**Known holes**|**Fixed**<br>**in**|**Part of the**<br>**live app**|
|---|---|---|---|---|
|zbus_names|Unknown|RUSTSEC-2026-0371 (Unknown)|no fix|not known|
|4.3.1|||yet||
|zvariant 5.9.2|Unknown|RUSTSEC-2026-0370 (Unknown)|no fix<br>yet|not known|
|zvariant_derive|Unknown|RUSTSEC-2026-0372 (Unknown)|no fix|not known|
|5.9.2|||yet||



Every hole with a link: security/KNOWN-HOLES.md. 

## **What if** 

|**If**|**Can you recover?**|**What is missing**|
|---|---|---|
|The computer<br>dies while Slate is<br>saving|Partly. Files are swapped in whole, so saved chats survive. A<br>reply or agent run in progress is lost, and the thread shows an<br>empty reply marked complete|Saving during a running answer, and a mark<br>that it was cut off|
|The disk is full|No, not for new work. Old files stay intact, but Slate goes on<br>as normal while nothing new is saved. The agent also edits on<br>when its restore point fails|A lasting warning, a repeated save, and a<br>stop or question when there is no restore<br>point|
|A workspace file<br>is damaged|Partly. A damaged chat or project list is moved aside and the<br>rest opens. There is no earlier copy to go back to. A file that is<br>only locked for a moment can be overwritten with an empty<br>one, and one malformed reply can blank the window at every<br>start|An automatic earlier copy, a restore button,<br>a retry when reading fails, and a net for<br>display errors|
|The laptop is lost|No, unless the user made their own backup. Chats, drafts,<br>settings and undo copies exist only there. Chats are readable<br>files, so without disk encryption a finder can read them|Backup and restore in Slate, and advice to<br>encrypt the disk and withdraw the cloud<br>keys at each provider|
|Ollama is absent<br>or changes|Absent: yes, within minutes. Changed: partly. Chat, agent and<br>model list all depend on its present way of answering, and<br>Slate does not check the version|The version check at start, a list of tested<br>Ollama versions, and an update notice so<br>that a repaired Slate reaches people|
|A cloud provider<br>refuses the key|Yes. The chat says the key was rejected and where to change<br>it; the question stays in the thread. An empty account or a<br>blocked region gets the wrong explanation|The provider's own reason in the message,<br>and a button to the key settings|
|A hostile project<br>or model answer|No. A prepared folder can run a stranger's program as soon as<br>it is opened, before any question. After that the whole user<br>account counts as taken over. Hostile answers are held back<br>better, but edits are approved without seeing their text|The repair of the git gaps, a question<br>whether to trust a new folder, and the text of<br>an edit on its approval card|
|A bad version is<br>released|Partly. The maker can publish a repaired version and older<br>setup files can be installed. Users are not told. If the bad<br>version changed the file format, the older one opens the data<br>but saves nothing|Tests before publishing, a notice in the app,<br>and written steps for withdrawing a version<br>and going back|
|The GitHub<br>account or signing<br>certificate leaks|Partly, if someone notices. Access can be withdrawn, but a<br>swapped setup file looks like the real one, because v0.5.0 is<br>unsigned and its checksum stands only in a planning<br>document. Users who installed it cannot be reached|A signed setup, a checksum beside the<br>download, releases that cannot be<br>replaced, a list of accounts and keys with<br>how to withdraw each, and a security<br>contact|
|The maintainer is<br>gone|Partly. Code, licence and build steps are public, so others can<br>continue under a new address. By the documents, nobody<br>else can publish at the known address or sign|A second person with access, a list of<br>accounts, and the plan and design files that<br>exist only on the owner's computer|



Findings from this drill: DRILL-1, DRILL-2. 

Audit of Slate 

104 / 110 

## **Suppliers and costs** 

|**Supplier**|**Used for**|**Data it gets**|**Cost per month**|**Leaving it**|**What to do**|
|---|---|---|---|---|---|
|Ollama|Runs the local<br>models; the setup<br>can download it|Chats stay on the<br>machine. Its download<br>site and model library<br>see the network<br>address and the<br>model names|unknown|Hard: chat,<br>agent and<br>model<br>manager are<br>built on it|already self-hosted:<br>llama.cpp's server already<br>works for plain chat as a<br>custom endpoint, but<br>without the agent's tools;<br>the user updates it|
|OpenAI,<br>Anthropic,<br>OpenRouter,<br>Groq, xAI|Optional cloud<br>models|The whole thread, the<br>system prompt, the<br>key and the network<br>address|Paid by the user;<br>docs name some<br>free models at<br>OpenRouter and<br>Groq|Easy: choose<br>another<br>model|keep, limit the data<br>shared: A local model in<br>Ollama, or an own<br>OpenAI-compatible server<br>such as vLLM: a machine<br>with a strong graphics<br>card and regular updates|
|GitHub|Code, automatic<br>tests, building and<br>offering the setup<br>program|Code, contributors'<br>names and email<br>addresses;<br>downloaders' network<br>addresses|unknown|Medium: two<br>workflows<br>and all<br>download<br>links|keep, limit the data<br>shared: Forgejo on a<br>small server with its own<br>Windows machine for<br>building; monthly updates<br>and backups. Hardly<br>worth it here|
|Microsoft<br>WebView2|Draws Slate's<br>window; the setup<br>downloads it when<br>missing|Network address at<br>download; what it<br>reports to Microsoft<br>follows the Windows<br>settings|unknown|Hard: the<br>window<br>depends on it|keep, limit the data<br>shared: None that fits; a<br>browser engine of its own<br>would make Slate far<br>larger|
|pyke<br>(cdn.pyke.io)|Ready-made ONNX<br>Runtime and<br>DirectML for voice,<br>fetched while<br>building|Network address of<br>the building machine|unknown|Easy|replace: A copy of the one<br>archive in an own release<br>or storage, renewed with<br>each new version of the<br>ort package|
|npm and<br>crates.io|Packages for<br>building|Network address of<br>the building machine|unknown|Medium|keep, limit the data<br>shared: cargo vendor and<br>a saved npm cache keep<br>a release buildable: disk<br>space and one step per<br>release|
|Hugging Face|Source of the<br>bundled voice<br>recording and usual<br>source of voice<br>models; Slate itself<br>does not contact it|Network address of<br>whoever downloads<br>models|unknown|Easy|keep, limit the data<br>shared: An own copy of<br>the models on any file<br>server: several GB, and<br>the makers' credits must<br>stay with them|
|shields.io|Two badges in the<br>README|Nothing about Slate's<br>users; readers of the<br>README on GitHub|unknown|Easy: two<br>lines|replace: Plain text for<br>version and licence; no<br>upkeep|
|DigiCert time<br>stamp|Dates the signature<br>of the setup, only<br>when a certificate is<br>set up|A checksum of the<br>program file|unknown|Easy: one<br>address|keep, limit the data<br>shared: Another public<br>time stamp service;<br>running one's own is of<br>no use, because Windows<br>must trust it|



The coding app that ran this audit (Claude Code) is a supplier too: it received the project's code. 

Audit of Slate 

105 / 110 

## **Data map** 

|**Personal data**|**Where it is**|**Who can**<br>**see it**|**Goes to**|**Export**|**Delete**|
|---|---|---|---|---|---|
|Chats with all<br>messages,<br>and unsent<br>drafts|Readable files in<br>%LOCALAPPDATA%\dev.slate.workspace,<br>no end date|Whoever<br>uses this<br>Windows<br>account, and<br>programs<br>running<br>under it|With a cloud<br>model, that<br>provider gets<br>the whole<br>thread. With a<br>remote<br>Ollama, that<br>machine|None in the<br>app; the files<br>can be<br>copied by<br>hand|Per chat, but<br>attachments<br>and file copies<br>stay|
|Attached<br>pictures, PDFs<br>and text files|Folder attachments, no end date|The same<br>Windows<br>account|Pictures go to<br>Ollama only;<br>cloud models<br>get no<br>attached files|By hand from<br>the folder|Only before<br>sending, or<br>with the full<br>uninstall|
|Earlier<br>versions of<br>project files<br>the agent<br>changed|Folder snapshots, no end date|The same<br>Windows<br>account|None|By hand|Only with the<br>full uninstall|
|Checkpoints<br>of whole<br>projects|The project's own git data, or shadow-git in<br>Slate's folder for projects without git|Whoever can<br>read the<br>project<br>folder|None, unless<br>someone<br>mirrors the<br>whole<br>repository<br>including<br>Slate's labels|With git|No button; old<br>ones never<br>disappear|
|API keys of<br>cloud<br>providers|Windows Credential Manager (keychain on<br>other systems)|Programs of<br>the same<br>Windows<br>account|Each key goes<br>to its own<br>provider|None, on<br>purpose|Forget or<br>Remove in<br>Settings ><br>Cloud; not by<br>the uninstaller|
|Voice:<br>microphone<br>sound and the<br>text made<br>from it|Processed on the computer; the text<br>becomes part of the chat|The same<br>Windows<br>account|None for the<br>sound; the<br>text follows<br>the chat|As part of the<br>chat|With the chat|
|User name<br>and folder<br>paths of the<br>computer|Added to each message for local models;<br>also in settings and open projects|The local<br>model|A remote<br>Ollama gets<br>them; cloud<br>providers do<br>not|Not needed|With the full<br>uninstall|
|Program log<br>and crash files|Folder logs, 7 files of 10 MB; crash files<br>without end date|The same<br>Windows<br>account;<br>others only if<br>the user<br>sends them|None|The files<br>themselves|With the full<br>uninstall|
|The<br>developer's<br>email address|Public git history|Everyone|GitHub|Not needed|Not practical; a<br>no-reply<br>address helps<br>from now on|



Audit of Slate 

106 / 110 

## **Suggestions** 

### **UI** 

- **S-1** Show the change before it happens, in one consistent review. Now it feels fast, calm and professional, but slippery at the moments that count: approving and undoing. Seeing each edit first would earn the trust an agent needs. Effort: medium. 

- **S-8** Put "Open a project folder" and recent folders on the start screen. A new user sees a logo and a message box, but almost everything needs a folder. Today that button is two clicks away in a side panel. This one change would lift the first minutes most. Effort: medium. 

- **S-11** Hide the Run tab until it does something. One of four tabs on the right only says that it is not available yet. Effort: small. 

- **S-12** Colour added and removed lines in changes. Both are shown in grey with only a plus or minus. A soft green and red make a long change quicker to judge before approving more work. Effort: small. 

##### How S-1 could look: 

```
+------------------------------------------+
| Edit src/App.tsx            +2  -1        |
|  4 - const [n, setN] = useState(0);       |
|  4 + const [count, setCount] = useState(0)|
|  5 + const label = `Clicked ${count}`;    |
|                     (scrolls after 12)    |
| [Allow for this session] [Deny] [Approve] |
+------------------------------------------+
 After approval, in Review:
 "Already in your files"  [Revert all] [Keep]
```

##### How S-8 could look: 

```
+--------------------------------------------+
|                  slate.                    |
|   [ Open a project folder ]   Ctrl+O       |
|   Recent:  slate-demo   my-api   website   |
|   ---------------- or ----------------     |
|   [ Ask Slate...                  Send ]   |
+--------------------------------------------+
```

### **Code** 

- **S-5** Run unit tests with the same compiler as the app. vite.config.ts uses the React Compiler, vitest.config.ts does not. The tests therefore check slightly different code from what users get. Effort: small. 

- **S-6** Test saving with a backend that behaves like Rust. The made-up backend forgets everything on reload and never refuses. One that remembers, refuses bad settings and keeps closed folders would have shown the two worst problems here. Effort: medium. 

- **S-9** Run the command tests on Windows too. Windows is the main platform, but the tests for commands, Git and terminal are switched off there. Effort: medium. 

- **S-10** Test undo with random sequences of edits. The existing tests check single steps. Random mixes of agent edits, hand edits and reverts would catch lost work automatically. Effort: medium. 

- **S-14** Replace the home-made terminal screen with xterm.js. The code calls it a fallback until xterm is available. 

- xterm already handles replies, paste marks, input methods, limits and resizing, which are six of the problems found here. Effort: medium. 

### **Feature** 

**S-2** Show the state of saving. A small "Saved" or "Not saved" near the thread title would let people trust the autosave and notice trouble early. Effort: small. 

Audit of Slate 

107 / 110 

- **S-3** Keep a deleted or replaced conversation for 30 days. Conversations are single files that are replaced in place. A copy kept aside would make any future mistake in saving harmless. Effort: medium. 

- **S-4** Export and back up all Slate data. Chats, settings and projects live in separate files on one computer. One button for a backup protects against disk failure and helps with moving. Effort: medium. 

- **S-13** Ask before closing while the agent is working. Closing the window ends the run without a question. A short dialog prevents half-finished edits. Effort: small. 

- **S-15** Add one page that says what is stored and sent. The facts are good but spread over several documents. A short PRIVACY.md, linked from README and About, answers the first question of careful users. Effort: small. 

- **S-16** Search the full text of threads. The filter looks at the title and a short preview only. After a few weeks, people look for a word from the middle of an answer. The threads are local files, so a simple search is enough. Effort: medium. 

- **S-19** Show what cloud chats cost, with a monthly limit. Each message resends up to about 24,000 tokens, or 785,000 at the largest context setting. People with paid keys see no sum anywhere and learn it from the bill. Effort: medium. 

### **Security** 

- **S-7** Tie each cloud key to its saved address. The window tells the core where to send a stored key. If the window is ever taken over, it could name its own address. Let the core store the address with the key and ask when it changes. Effort: medium. 

- **S-17** Require an approval before a release goes out. A protected GitHub environment for the publishing step means that a stolen login or a mistaken tag alone cannot send a new program to every user. Effort: small. 

- **S-18** Remove 16 permissions for commands that do not exist. The window is allowed to call commands such as start_mcp_server and create_worktree, which are not built. If one is added later it is open at once, without anyone deciding so. Effort: small. 

### **Self-hosting** 

- **S-20** Keep a second copy of code and setup programs. The code, its history and every download sit in one GitHub account. A mirror elsewhere survives a locked or lost account. Effort: small. 

## **Not checked, and how this audit ran** 

- **Code:** partly checked: the Windows app and the setup program were read, not run; Rust parts were compiled and tested on a Mac. 

- **UI and feel:** partly checked: with a stand-in backend in a browser, not in the Windows app or with a screen reader. 

- **Security:** partly checked: nothing was run on Windows, and the setup program was only read. 

- **Server:** skipped: there is no server. 

- **Data and legal:** partly checked: licences were read for all npm packages, but for 66 of 715 Rust packages. 

- **Promise vs reality:** partly checked: promises that need Windows, a graphics card, real models or a cloud key were followed in the code. 

- **Speed:** partly checked: the interface was measured on a Mac; the Rust core and the Windows window were not timed. 

- **AI features:** partly checked: no real model, microphone or provider was used. 

- **Languages:** skipped: the app is in English only, for developers. 

- **Handover:** partly checked: the steps for Windows were compared with the files, not run. 

- **Founder:** skipped: it is not meant to make money. 

Audit of Slate 

108 / 110 

- **Running app:** partly checked: the web part ran with the project's stand-in backend; the Windows app did not run. 

- Nothing ran on Windows, the main system of Slate: the app, the setup program, PowerShell commands and the terminal there are judged from the code. 

- No real Ollama, cloud provider, microphone or graphics card was used. 

- The secret scanner was only read: a trial with made-up secrets was refused by the permission check of the coding app. 

- GitHub's own settings, such as who may publish a release, cannot be seen in the files. 

- Each serious fix was tried or read on its own, not all of them together in one copy. 

- Left out: src/design/icons/generated/: 119 icons written by scripts/build-icons.mjs, which code-9 checks. 

- Left out: icons/src/: 117 icon drawings of one kind, code-9 checks the program that reads them. 

25 December 2026, in Claude Code, with 42 agents. Model asked for: opus. Every confirmed Critical and High finding was tested by a second agent that tried to disprove it. 0 false alarms were dropped. Made with version 1.10.0 of the audit skill. The project's own files did not change during the audit. 

Assumed, because nobody said otherwise: 

- Slate is not meant to make money. 

- Its users are developers, mostly on Windows. 

- English is the only language its users need. 

Questions only you can answer: 

- May automatic approval stay paused in a thread once the AI has read a file there? That is the price of the fix for SEC-2. 

- Does the terminal show anything on Windows 10 and 11? One start on each settles CODE-17. 

### **Skills that ran** 

|**Skill**|**Version**|**Ran**|
|---|---|---|
|security-test-skill|1.29.0|in full|
|impeccable|4.13.20|in full|
|ui-ux-pro-max|2.15.0|in full|
|taste-skill|2.6|in full|
|web-design-guidelines|1.1.0|in full|
|redesign-skill|e04409a|in full|
|seo-audit|2.3.1|in full|
|ai-seo|2.14.2|in full|
|cro|2.2.1|in full|
|copy-editing|2.2.5|in full|
|vercel-react-best-practices|1.0.0|in full|
|supabase-postgres-best-practices|1.1.1|not run: it does not use Postgres|
|founder-board|fd9385b|not run: it is not meant to make money|
|founder-competitors|fd9385b|not run: it is not meant to make money|
|founder-consumer|fd9385b|not run: nobody asked for simulated buyers|
|founder-pricing|fd9385b|not run: it is not meant to make money|



Audit of Slate 

109 / 110 

|**Skill**|**Version**|**Ran**|
|---|---|---|
|founder-offer|fd9385b|not run: it is not meant to make money|
|founder-cfo|fd9385b|not run: it is not meant to make money|
|founder-marketing|fd9385b|not run: it is not meant to make money|
|founder-brand|fd9385b|not run: it is not meant to make money|
|founder-ops|fd9385b|not run: it is not meant to make money|
|founder-launch|fd9385b|not run: it is not meant to make money|
|founder-plan|fd9385b|not run: it is not meant to make money|



Security: every hit of the scanner was read by an agent (9 confirmed, 2 harmless because of something else, 98 false alarms). So were 0 addresses, and 118 files from top to bottom. 

What each skill wrote is in the folder skills beside this report. 

Audit of Slate 

110 / 110 

