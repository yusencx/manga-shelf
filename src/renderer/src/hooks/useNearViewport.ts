import { useEffect, useRef, useState, type RefObject } from 'react'

/** 元素接近视口后才返回 true，用于书架封面和滚动阅读的懒加载。 */
export function useNearViewport<T extends HTMLElement>(
  rootMargin = '300px'
): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    if (near) return
    const element = ref.current
    if (!element) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [near, rootMargin])

  return [ref, near]
}
