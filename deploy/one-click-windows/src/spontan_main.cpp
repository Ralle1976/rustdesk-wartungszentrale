#include "ui/win32_ui.h"

#include <windows.h>
#include <shellapi.h>

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  int argc = 0;
  wchar_t** argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  wartung::UiLaunchArgs args = wartung::parse_cli_args(argc, argv, false);
  if (argv) LocalFree(argv);
  return wartung::run_oneclick_gui(args);
}
