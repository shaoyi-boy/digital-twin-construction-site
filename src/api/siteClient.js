// 前端与后端的实时连接：接收管理员下发的全局风险状态、进度更新与广播通知
import { io } from 'socket.io-client'

export function connectSite({ base = '', onState, onNotice, onConnect, onDisconnect }) {
  const socket = io(base || undefined, {
    path: '/socket.io',
    withCredentials: true,
  })

  socket.on('connect', () => onConnect?.())
  socket.on('disconnect', () => onDisconnect?.())
  socket.on('connect_error', () => onDisconnect?.())
  socket.on('site:state', (state) => onState?.(state))
  socket.on('broadcast:notice', (payload) => onNotice?.(payload))

  return socket
}
