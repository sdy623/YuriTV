import { animate, springValue } from 'motion';
import { SpatialNavigation as nav, ROOT_FOCUS_KEY } from '@noriginmedia/norigin-spatial-navigation-core';
import { createElement, Bell, CalendarClock, Video, Square, CircleDot, Download, Trash2, FastForward, House, Plus, BookOpen, Play, Pause, SkipBack, SkipForward, Search, ListVideo, Monitor, Tv, Star, ChevronLeft, ChevronRight, ChevronDown, Volume2, VolumeX, PanelLeft, CalendarDays, Captions, Info, Settings2, X, Radio, Maximize, Minimize, Ellipsis, AudioLines, CirclePlay, CircleHelp, Clock3, PictureInPicture2, RotateCcw, ArrowLeft, Check, Columns2, Grid2x2, Signal, Expand } from 'lucide';
const icons={Bell, CalendarClock, Video, Square, CircleDot, Download, Trash2, FastForward, House, Plus, BookOpen, Play, Pause, SkipBack, SkipForward, Search, ListVideo, Monitor, Tv, Star, ChevronLeft, ChevronRight, ChevronDown, Volume2, VolumeX, PanelLeft, CalendarDays, Captions, Info, Settings2, X, Radio, Maximize, Minimize, Ellipsis, AudioLines, CirclePlay, CircleHelp, Clock3, PictureInPicture2, RotateCcw, ArrowLeft, Check, Columns2, Grid2x2, Signal, Expand};
window.fx={animate,springValue,nav,ROOT_FOCUS_KEY,icon(name){
  const node=createElement(icons[name]);
  node.setAttribute('aria-hidden','true');
  return node.outerHTML;
}};
