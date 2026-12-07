@echo off
rem Starts install-rustdesk.ps1 with administrator rights and keeps the window open.
rem This is the workstation variant: every session is confirmed at the device.
rem For a server use Install-RustDesk-Server.cmd.
rem No argument of the caller is read here on purpose: an argument would end up in the
rem command line of the elevated PowerShell, and a name that anyone can change must
rem never reach a command line.
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoExit -NoProfile -ExecutionPolicy Bypass -File \"%~dp0install-rustdesk.ps1\" -DeviceType Workstation'"
