import '@testing-library/jest-dom'
import { configure } from '@testing-library/react'

// Wait up to 5 seconds for something to appear before a test fails (the default is 1 second).
configure({ asyncUtilTimeout: 5000 })
