# Adds "MeetSpace 3D (Rust)" to the Start Menu and Desktop (current user only).
# Run:  powershell -ExecutionPolicy Bypass -File install_shortcuts.ps1
# Remove: delete the two "MeetSpace 3D (Rust).lnk" files. The Python app's "MeetSpace 3D" shortcuts are not touched.

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $here "src-tauri\target\release\MeetSpace3D.exe"
if (-not (Test-Path $exe)) { throw "MeetSpace3D.exe not found - build it first: cd src-tauri; cargo build --release" }

$shell = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("Desktop"))) {
    $lnk = Join-Path $dir "MeetSpace 3D (Rust).lnk"
    $s = $shell.CreateShortcut($lnk)
    $s.TargetPath = $exe
    $s.WorkingDirectory = Split-Path -Parent $exe
    $s.IconLocation = "$exe,0"
    $s.Description = "MeetSpace 3D (Rust edition) - meeting room camera, audio, display and cabling planner"
    $s.Save()
    "Created $lnk"
}
