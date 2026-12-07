@echo off
rem Server variant: unattended with password. Workstations use Install-RustDesk.cmd.
rem The device type is written in as a fixed word, so that no argument of the caller can
rem reach the command line of the elevated PowerShell.
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoExit -NoProfile -ExecutionPolicy Bypass -File \"%~dp0install-rustdesk.ps1\" -DeviceType Server'"
