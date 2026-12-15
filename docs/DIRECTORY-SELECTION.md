# Folder selection

Choose **Browse** or type a path when selecting a project, importing a local Skill or adding a scan root. The picker opens on the computer running Rigshelf. For a remote workbench, enter a path on the remote machine.

## Choose a project

Select an existing folder. An empty folder works too. Choosing a known project or browsing to one starts inspection. If you type a path, choose **Build my kit**. You can cancel Browse without losing your previous selection.

Inspection suggests a kit. Review the [setup plan](QUICKSTART.md#set-up-a-project) before applying changes.

## If Browse doesn't open

Finish any open picker first. Only one can run at a time, and it closes after three minutes. If the machine has no desktop session or the picker is unavailable, enter the path by hand.

| Platform | Adapter | Status |
| --- | --- | --- |
| macOS | `/usr/bin/osascript` with a fixed `choose folder` script | Tested on macOS. |
| Windows | PowerShell with the system WinForms `FolderBrowserDialog` | Not yet tested on a Windows desktop. |
| Linux desktop | Installed `zenity`, falling back to installed `kdialog` | Both pickers were tested on a virtual X11 display. GNOME, KDE and Wayland sessions remain unverified. No packages are installed automatically. |

On Linux, the picker uses the desktop session's display and X11 authority settings. Cancelling leaves the previous selection in place. If the session has no display or no picker is installed, enter a path manually.

The adapters follow the platform documentation: [AppleScript commands](https://developer.apple.com/library/archive/documentation/AppleScript/Conceptual/AppleScriptLangGuide/reference/ASLR_cmds.html), [WinForms FolderBrowserDialog](https://learn.microsoft.com/en-us/dotnet/api/system.windows.forms.folderbrowserdialog), [KDialog directory selection](https://develop.kde.org/docs/administration/kdialog/) and the [GNOME Zenity source](https://github.com/GNOME/zenity).
