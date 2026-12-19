# The GNOME Shell the cockpit's functional checks run in: Ubuntu 26.04's own, drawn by Mesa's software renderer, with
# the tools scripts/resource-pulse-nested.sh calls. scripts/resource-pulse-functional-checks.sh builds it and runs it.
#
# The checks judge what the desktop shows, so the image holds what that depends on beside the shell: Ubuntu's default
# settings (the interface font above all, which the menus' widths follow), its icons and its wallpaper, a file manager
# (a drive's row takes a click only where an app opens folders) and a system monitor (the dropdown shows "Open
# Resources" only where one is installed). It has no gnome-calculator, so a measured pass (`perf`) refuses to start:
# a figure drawn by the CPU says nothing about a desktop.
#
# systemd is here for its busctl alone; nothing runs as a service manager.
FROM ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      gnome-shell gjs dbus dbus-daemon dbus-bin libglib2.0-bin dconf-gsettings-backend dconf-service \
      gir1.2-gtk-4.0 gir1.2-pango-1.0 gir1.2-gdm-1.0 \
      libgl1-mesa-dri libegl-mesa0 libegl1 libgles2 mesa-utils \
      fonts-ubuntu adwaita-icon-theme yaru-theme-gnome-shell yaru-theme-icon ubuntu-settings ubuntu-wallpapers \
      nautilus resources \
      systemd jq ripgrep gawk procps util-linux git ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*

# The two apps the cockpit looks for, as it looks for them: without one of them the checks would judge another desktop.
RUN gio mime inode/directory | grep -q 'org\.gnome\.Nautilus\.desktop' \
 && test -f /usr/share/applications/net.nokyan.Resources.desktop

# A plain user, as on a desktop, since root would hide a rights fault. It has the caller's user id, so that the records
# it writes to the caller's folder are the caller's.
ARG TESTER_UID=1000
RUN userdel --remove ubuntu 2>/dev/null || true; \
    useradd --create-home --uid "$TESTER_UID" --shell /bin/bash tester
ENV XDG_RUNTIME_DIR=/run/user/$TESTER_UID LANG=C.UTF-8
USER tester
WORKDIR /home/tester
