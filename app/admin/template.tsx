// 运营后台与工作台同一套路由级入场，保持全站一致的手感
export default function AdminTemplate({ children }: { children: React.ReactNode }) {
  return <div className="spatial-enter">{children}</div>;
}
